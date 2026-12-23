#!/usr/bin/env node
/**
 * Scraper link preset Alight Motion dari postingan TikTok
 *
 * Sumber data: TikWM (https://www.tikwm.com/api/)
 *   - GET /api/                 -> metadata video (id, author, title, content_desc, comment_count)
 *   - GET /api/comment/list     -> komentar (maks 2 halaman)
 *   - GET /api/comment/reply    -> balasan komentar (maks 3 thread)
 *   - GET /api/user/info/       -> bio & bio link author
 *
 * Link preset yang dikenali:
 *   - alight.link/<key>                              -> tipe 5MB
 *   - alightcreative.com/am/share/...                -> tipe 5MB
 *   - alightmotion.com/am/share/...                  -> tipe 5MB
 *   - drive.google.com/file/d/<id> (jika ada hint xml) -> tipe XML
 *   - mediafire.com/file/<key>/...  (jika ada hint xml) -> tipe XML
 *   - URL apa pun berakhiran .xml                    -> tipe XML
 *
 * Standalone, tanpa dependency eksternal. Node >= 18.
 * Komentar hanya ada di header ini; badan kode tanpa komentar.
 *
 * Pemakaian CLI:
 *   node ampreset.js <url-tiktok>
 *   node ampreset.js https://www.tiktok.com/@user/video/123456789
 *   node ampreset.js "cek ini https://vt.tiktok.com/xxxxx"
 *   node ampreset.js <url> --timeout 45000
 *   node ampreset.js --help
 *
 * Opsi:
 *   --timeout MS   timeout total dalam ms (default: 45000)
 */

import fs from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const TIKWM = 'https://www.tikwm.com'
const TIKTOK_REGEX = /https?:\/\/(?:www\.|vt\.|vm\.|m\.)?tiktok\.com\/[^\s<>"']+/gi
const VIDEO_PATH = /^\/@[a-z0-9_.]+\/(?:video|photo)\/\d+\/?$/i
const LINK_REGEX = /(?:https?:\/\/[^\s<>"'|]+|\b(?:alight\.link|alightcreative\.com|drive\.google\.com|(?:www\.)?mediafire\.com)\/[^\s<>"'|]+)/gi
const MAX_PRESETS = 10
const MAX_COMMENT_PAGES = 2
const MAX_REPLY_THREADS = 3
const REQUEST_GAP_MS = 1200

let requestQueue = Promise.resolve()
let lastRequestAt = 0

class TikTokDataUnavailable extends Error {}

export function extractTikTokUrl(text) {
  if (typeof text !== 'string') return null
  for (const match of text.match(TIKTOK_REGEX) ?? []) {
    let url
    try {
      url = new URL(match.replace(/[).,;'"\]*]+$/, ''))
    } catch {
      continue
    }
    url.protocol = 'https:'
    url.search = ''
    url.hash = ''
    if (url.pathname === '/') continue
    if (
      VIDEO_PATH.test(url.pathname) ||
      (/^(?:vt|vm)\.tiktok\.com$/.test(url.hostname) && /^\/[\w-]+\/?$/.test(url.pathname)) ||
      /^\/t\/[\w-]+\/?$/.test(url.pathname)
    ) {
      return url.href
    }
  }
  return null
}

export function formatSource(source, detail) {
  const label = {
    caption: 'caption',
    description: 'deskripsi',
    comment: 'komentar',
    reply: 'balasan',
    bio: 'bio',
    bioLink: 'tautan bio',
  }[source] || source || 'tidak diketahui'
  return detail ? `${label} (${detail})` : label
}

async function getTikwm(path, params, signal) {
  const run = requestQueue.then(async () => {
    const wait = lastRequestAt + REQUEST_GAP_MS - Date.now()
    if (wait > 0) await delay(wait, undefined, { signal })
    signal.throwIfAborted()
    lastRequestAt = Date.now()
    return requestTikwm(path, params, signal)
  })
  requestQueue = run.catch(() => {})
  return run
}

async function requestTikwm(path, params, signal) {
  const res = await fetch(`${TIKWM}${path}?${new URLSearchParams(params)}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  })
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    throw new Error(
      res.status === 429 || res.status === 403
        ? 'Layanan TikWM membatasi akses. Coba lagi nanti.'
        : `Layanan TikWM HTTP ${res.status}`
    )
  }
  const payload = await res.json().catch((err) => {
    if (err instanceof SyntaxError) throw new Error('Respons TikWM bukan JSON yang valid')
    throw err
  })
  if (payload?.code !== 0 || !payload.data || typeof payload.data !== 'object') {
    if (/limit|too many|frequen|rate/i.test(payload?.msg ?? '')) {
      throw new Error('Layanan TikWM sedang sibuk. Coba lagi nanti.')
    }
    throw new TikTokDataUnavailable(
      payload?.msg || 'Data TikTok tidak tersedia. Pastikan postingan publik dan link valid.'
    )
  }
  return payload.data
}

async function resolveShortLink(link, signal) {
  for (let i = 0; i < 3; i += 1) {
    const current = new URL(link)
    if (VIDEO_PATH.test(current.pathname)) return link
    const response = await fetch(link, {
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    })
    await response.body?.cancel().catch(() => {})
    if (response.status < 300 || response.status >= 400 || !response.headers.get('location')) break
    const next = new URL(response.headers.get('location'), link)
    if (
      next.port ||
      next.username ||
      next.password ||
      !/^https?:$/.test(next.protocol) ||
      !/^(?:(?:www|m|vt|vm)\.)?tiktok\.com$/.test(next.hostname)
    ) {
      break
    }
    const validated = extractTikTokUrl(next.href)
    if (!validated || validated === link) break
    link = validated
  }
  return VIDEO_PATH.test(new URL(link).pathname) ? link : null
}

function username(user) {
  const name = user?.unique_id ?? user?.uniqueId
  return typeof name === 'string' && /^[\w.]{1,30}$/.test(name) ? name : ''
}

export async function fetchPost(tiktokUrl, options = {}) {
  const { timeoutMs = 45000 } = options
  const link = extractTikTokUrl(tiktokUrl)
  if (!link) {
    throw new Error('Gunakan link video, foto, atau tautan pendek TikTok yang valid.')
  }
  const signal = AbortSignal.timeout(timeoutMs)
  let video
  try {
    video = await getTikwm('/api/', { url: link }, signal)
  } catch (err) {
    if (
      !(err instanceof TikTokDataUnavailable) ||
      signal.aborted ||
      VIDEO_PATH.test(new URL(link).pathname)
    ) {
      throw err
    }
    const expanded = await resolveShortLink(link, signal)
    if (!expanded) throw err
    video = await getTikwm('/api/', { url: expanded }, signal)
  }
  const id = String(video.id ?? '')
  if (!/^\d{10,25}$/.test(id)) throw new Error('ID postingan TikTok tidak ditemukan.')
  const author = username(video.author)
  const nickname = typeof video.author?.nickname === 'string' ? video.author.nickname : ''
  const kind =
    /\/photo\//.test(new URL(link).pathname) || (Array.isArray(video.images) && video.images.length)
      ? 'photo'
      : 'video'
  return {
    video,
    id,
    author,
    kind,
    videoUrl: author ? `https://www.tiktok.com/@${author}/${kind}/${id}` : link,
    authorDetail: { nickname, uniqueId: author },
  }
}

function presetFromLink(raw, hasXmlHint) {
  try {
    const cleaned = raw.replace(/[).,;!?\]*]+$/, '')
    const url = new URL(/^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`)
    if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password) {
      return null
    }
    const host = url.hostname.replace(/^www\./, '')
    if (
      (host === 'alight.link' && /^\/[a-z0-9_-]+\/?$/i.test(url.pathname)) ||
      (['alightcreative.com', 'alightmotion.com'].includes(host) && /^\/am\/share\//i.test(url.pathname))
    ) {
      return {
        key: `${host}${url.pathname.replace(/\/$/, '')}`,
        url: url.href,
        type: '5MB',
        title: 'Preset Alight Motion',
      }
    }
    const isDrive =
      host === 'drive.google.com' &&
      (/^\/file\/d\/[\w-]+(?:\/|$)/.test(url.pathname) ||
        (['/open', '/uc'].includes(url.pathname) && /^[\w-]+$/.test(url.searchParams.get('id') ?? '')))
    const isMediaFire = host === 'mediafire.com' && /^\/file\/[\w-]+(?:\/|$)/.test(url.pathname)
    const isXml = /\.xml(?:\/|$)/i.test(url.pathname)
    if (isXml || (hasXmlHint && (isDrive || isMediaFire))) {
      const id = isDrive
        ? url.pathname.match(/^\/file\/d\/([\w-]+)/)?.[1] || url.searchParams.get('id')
        : isMediaFire
          ? url.pathname.match(/^\/file\/([\w-]+)/)?.[1]
          : null
      return {
        key: id ? `${host}/${id}` : url.href,
        url: url.href,
        type: 'XML',
        title: 'Preset XML',
      }
    }
  } catch {}
  return null
}

export async function findPresetLinks(post, options = {}) {
  const { timeoutMs = 45000 } = options
  const { video, id, author, videoUrl, authorDetail } = post
  const signal = AbortSignal.timeout(timeoutMs)
  const matches = new Map()
  const threads = []
  let partial = false

  function scan(text, source, detail, byAuthor = false) {
    if (typeof text !== 'string') return
    const labels = /\b(?:xml|preset)\b/i
    for (const match of text.matchAll(LINK_REGEX)) {
      const context = text.slice(Math.max(0, match.index - 48), match.index)
      const suffix = text.slice(match.index + match[0].length).match(/^\s*\(\s*xml\b/i)
      const item = presetFromLink(match[0], labels.test(context) || Boolean(suffix))
      if (!item) continue
      const { key, ...preset } = item
      const existing = matches.get(key)
      if ((!existing && matches.size < MAX_PRESETS) || (existing && byAuthor && !existing.by_author)) {
        matches.set(key, {
          ...preset,
          source,
          detail,
          by_author: byAuthor,
        })
      }
    }
  }

  async function optional(path, params) {
    if (signal.aborted) {
      partial = true
      return null
    }
    try {
      return await getTikwm(path, params, signal)
    } catch {
      partial = true
      return null
    }
  }

  const descriptions = Array.isArray(video.content_desc)
    ? video.content_desc
    : [video.content_desc]
  const videoCaption =
    (typeof video.title === 'string' ? video.title.trim() : '') ||
    descriptions
      .filter((text) => typeof text === 'string')
      .map((text) => text.trim())
      .filter(Boolean)
      .join('\n')
  scan(video.title, 'caption', '', true)
  for (const text of descriptions) scan(text, 'description', '', true)

  function scanComment(comment, source) {
    const name = username(comment?.user)
    scan(
      comment?.text,
      source,
      name ? `@${name}` : '',
      Boolean(author && name.toLowerCase() === author.toLowerCase())
    )
  }

  let cursor = '0'
  for (
    let page = 0;
    Number(video.comment_count) !== 0 && page < MAX_COMMENT_PAGES && matches.size < MAX_PRESETS;
    page += 1
  ) {
    const data = await optional('/api/comment/list', {
      url: id,
      count: '20',
      cursor,
    })
    if (!Array.isArray(data?.comments)) {
      partial = true
      break
    }
    for (const comment of data.comments) {
      scanComment(comment, 'comment')
      if (Number(comment?.reply_total) > 0 && /^\d{10,25}$/.test(String(comment.id))) {
        threads.push(comment)
      }
    }
    const next = String(data.cursor ?? '')
    if (!data.hasMore || !/^\d+$/.test(next) || next === cursor) break
    cursor = next
  }

  if (author && matches.size < MAX_PRESETS) {
    const profile = await optional('/api/user/info/', { unique_id: author })
    if (username(profile?.user).toLowerCase() === author.toLowerCase()) {
      scan(profile.user.signature, 'bio', '', true)
      scan(profile.user.bioLink?.link, 'bioLink', '', true)
    } else {
      partial = true
    }
  }

  const prioritized = [...new Map(threads.map((thread) => [String(thread.id), thread])).values()].sort(
    (a, b) =>
      Number(/\b(?:preset|xml|link|5\s*mb)\b/i.test(b.text)) -
      Number(/\b(?:preset|xml|link|5\s*mb)\b/i.test(a.text))
  )
  for (const thread of prioritized.slice(0, MAX_REPLY_THREADS)) {
    if (matches.size >= MAX_PRESETS) break
    const data = await optional('/api/comment/reply', {
      video_id: id,
      comment_id: String(thread.id),
      count: '15',
      cursor: '0',
    })
    if (!Array.isArray(data?.comments)) partial = true
    else for (const comment of data.comments) scanComment(comment, 'reply')
  }

  const presetLinks = [...matches.values()]
    .sort((a, b) => Number(b.by_author) - Number(a.by_author))
    .map((item, index) => ({
      index: index + 1,
      title: item.title,
      type: item.type,
      url: item.url,
      source: item.source,
      source_label: formatSource(item.source, item.detail),
      detail: item.detail || null,
      by_author: item.by_author,
    }))

  return {
    ok: true,
    provider: 'tikwm.com',
    tiktok_url: videoUrl,
    video_id: id,
    author: {
      username: authorDetail.uniqueId || null,
      nickname: authorDetail.nickname || null,
    },
    caption: videoCaption,
    found: presetLinks.length > 0,
    partial,
    count: presetLinks.length,
    preset_links: presetLinks,
  }
}

export async function scrapeAmPreset(input, options = {}) {
  const post = await fetchPost(input, options)
  return findPresetLinks(post, options)
}

function parseCliArgs(argv) {
  const opts = { input: null, timeout: 45000, help: false }
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      opts.help = true
    } else if (arg === '--timeout') {
      opts.timeout = Number(argv[i + 1]) || opts.timeout
      i += 1
    } else if (arg.startsWith('--timeout=')) {
      opts.timeout = Number(arg.slice(10)) || opts.timeout
    } else {
      positional.push(arg)
    }
  }
  if (positional.length) opts.input = positional.join(' ')
  return opts
}

function usage() {
  return {
    usage: 'node ampreset.js <url-tiktok> [--timeout MS]',
    contoh: [
      'node ampreset.js https://www.tiktok.com/@user/video/123456789',
      'node ampreset.js "cek https://vt.tiktok.com/xxxxx"',
    ],
    options: {
      '--timeout MS': 'timeout total dalam ms (default: 45000)',
    },
  }
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2))
  if (opts.help || !opts.input) {
    console.log(JSON.stringify(usage(), null, 2))
    return
  }
  if (!extractTikTokUrl(opts.input)) {
    throw new Error('Link TikTok tidak ditemukan di input')
  }
  const result = await scrapeAmPreset(opts.input, { timeoutMs: opts.timeout })
  console.log(JSON.stringify(result, null, 2))
}

let invokedDirectly = false
try {
  invokedDirectly =
    Boolean(process.argv[1]) &&
    fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url))
} catch {
  invokedDirectly = false
}

if (invokedDirectly) {
  main().catch((err) => {
    console.error(JSON.stringify({ error: err && err.message ? err.message : String(err) }, null, 2))
    process.exit(1)
  })
}
