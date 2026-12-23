# Scraper Link Preset Alight Motion dari TikTok

Klien/scraper tidak resmi untuk mencari **link preset Alight Motion** dari postingan TikTok — memindai caption, deskripsi, komentar, balasan komentar, bio, dan bio link kreator.

- Standalone, **tanpa dependency eksternal** (cukup Node.js 18+; memakai `fetch` bawaan)
- Format ESM (`import`/`export`)
- Output CLI berupa JSON
- Komentar di kode hanya ada di header penjelasan/cara penggunaan

## File

| File | Keterangan |
|---|---|
| `ampreset.js` | Scraper + CLI + module |
| `README-ampreset.md` | Dokumentasi ini |

## Sumber Data

Semua data diambil lewat API pihak ketiga **TikWM** (`https://www.tikwm.com/api/`), bukan API resmi TikTok:

| Endpoint TikWM | Fungsi |
|---|---|
| `GET /api/?url=<url-tiktok>` | Metadata video: `id`, `author`, `title`, `content_desc`, `comment_count` |
| `GET /api/comment/list?url=<id>&count=20&cursor=<cursor>` | Komentar (maks 2 halaman) |
| `GET /api/comment/reply?video_id=<id>&comment_id=<id>&count=15` | Balasan komentar (maks 3 thread) |
| `GET /api/user/info/?unique_id=<author>` | Bio & bio link author |

Request ke TikWM diantrekan dengan jeda minimal **1,2 detik**; timeout default total 45 detik.

## Cara Kerja

1. **Ambil URL TikTok** dari input (`extractTikTokUrl`), termasuk link pendek `vt.tiktok.com` / `vm.tiktok.com` yang di-resolve sampai dapat URL video/photo.
2. **`fetchPost(url)`** memanggil TikWM `/api/` untuk metadata postingan.
3. **`findPresetLinks(post)`** memindai teks dari:
   - `title` (caption)
   - `content_desc` (deskripsi)
   - komentar TikTok
   - balasan komentar (thread diprioritaskan yang mengandung `preset` / `xml` / `link` / `5mb`)
   - `signature` & `bioLink` author
4. **`presetFromLink`** mengenali link preset:
   - `alight.link/<key>` → tipe `5MB`
   - `alightcreative.com/am/share/...` atau `alightmotion.com/am/share/...` → tipe `5MB`
   - `drive.google.com/file/d/<id>` / `/open?id=` / `/uc?id=` → tipe `XML` (hanya jika ada kata `xml`/`preset` di sekitar link atau keterangan `(xml ...)`)
   - `mediafire.com/file/<key>/...` → tipe `XML` (dengan syarat hint yang sama)
   - URL berakhiran `.xml` → tipe `XML`
5. **Deduplikasi** berdasarkan host+path / host+id, maksimal **10 preset**.
6. **Prioritas**: link yang diposting oleh author TikTok (`by_author: true`) diurutkan paling atas.

Catatan: plugin ini hanya **mengumpulkan link preset**, bukan mengunduh atau mengimpor file preset.

## Pemakaian CLI

```bash
cd /root/fanza

# cari preset dari link TikTok
node ampreset.js "https://www.tiktok.com/@user/video/123456789"

# input berupa teks yang berisi link TikTok
node ampreset.js "cek preset ini https://vt.tiktok.com/xxxxx"

# atur timeout total
node ampreset.js "<url>" --timeout 60000

# bantuan
node ampreset.js --help
```

### Opsi CLI

| Opsi | Keterangan |
|---|---|
| `--timeout MS` | Timeout total dalam milidetik (default: `45000`) |
| `--help`, `-h` | Tampilkan bantuan |

## Contoh Output

```json
{
  "ok": true,
  "provider": "tikwm.com",
  "tiktok_url": "https://www.tiktok.com/@hirosekai/video/7521429383085706501",
  "video_id": "7521429383085706501",
  "author": {
    "username": "hirosekai",
    "nickname": "ISEKAI CREATOR MOTION offial"
  },
  "caption": "coba da kasih beranih#alightmotion #presetdibawah5mb #preset #alightxml ...",
  "found": true,
  "partial": false,
  "count": 2,
  "preset_links": [
    {
      "index": 1,
      "title": "Preset Alight Motion",
      "type": "5MB",
      "url": "https://alight.link/qyHHjh8y9ZjFTsQUA",
      "source": "comment",
      "source_label": "komentar (@hirosekai)",
      "detail": "@hirosekai",
      "by_author": true
    },
    {
      "index": 2,
      "title": "Preset XML",
      "type": "XML",
      "url": "https://drive.google.com/file/d/1f5J9zPLSOtrghhEpnL7l3jaZ1Wh7b7YO/view?usp=drivesdk",
      "source": "comment",
      "source_label": "komentar (@hirosekai)",
      "detail": "@hirosekai",
      "by_author": true
    }
  ]
}
```

### Field Output

| Field | Keterangan |
|---|---|
| `ok` | `true` jika berhasil |
| `provider` | `tikwm.com` |
| `tiktok_url` | URL video TikTok yang diproses |
| `video_id` | ID postingan TikTok |
| `author` | `username` dan `nickname` kreator |
| `caption` | Caption/deskripsi video |
| `found` | Apakah ada preset yang ditemukan |
| `partial` | `true` jika sebagian sumber gagal dibaca (mis. komentar/bio) |
| `count` | Jumlah preset yang ditemukan |
| `preset_links[]` | `index`, `title`, `type` (`5MB`/`XML`), `url`, `source`, `source_label`, `detail`, `by_author` |

Nilai `source`: `caption`, `description`, `comment`, `reply`, `bio`, `bioLink`.

### Contoh output error

```json
{
  "error": "Link TikTok tidak ditemukan di input"
}
```

Exit code `1`.

## Pemakaian sebagai Module (ESM)

```js
import {
  scrapeAmPreset,
  fetchPost,
  findPresetLinks,
  extractTikTokUrl,
  formatSource,
} from './ampreset.js';

const result = await scrapeAmPreset('https://www.tiktok.com/@user/video/123456789');
console.log(result.found, result.preset_links);

// bertahap
const url = extractTikTokUrl('cek https://vt.tiktok.com/xxxxx');
const post = await fetchPost(url);
const presets = await findPresetLinks(post);

// format label sumber
console.log(formatSource('comment', '@user')); // "komentar (@user)"
```

### API yang diekspor

| Export | Deskripsi |
|---|---|
| `scrapeAmPreset(input, options = {})` | Gabungan `fetchPost` + `findPresetLinks`. `options`: `timeoutMs` |
| `fetchPost(tiktokUrl, options = {})` | Ambil metadata post via TikWM (`options.timeoutMs`). Melempar error jika URL/data tidak valid |
| `findPresetLinks(post, options = {})` | Cari link preset dari post (caption, komentar, balasan, bio) |
| `extractTikTokUrl(text)` | Ambil URL video/photo/short link TikTok dari teks; `null` jika tidak ada |
| `formatSource(source, detail)` | Format label sumber (`komentar (@user)`, `bio`, dll.) |

## Hasil Pengujian

Input: `https://www.tiktok.com/@hirosekai/video/7521429383085706501`

- `ok: true`, `found: true`, `partial: false`, `count: 2`
- 1 link preset `alight.link` (tipe 5MB) + 1 link XML Google Drive
- Keduanya berasal dari komentar author (`@hirosekai`), `by_author: true`
- Waktu proses ±6,6 detik
- Link tidak valid → error JSON rapi, exit code 1

## Catatan & Batasan

- Tidak resmi; bergantung pada TikWM (`tikwm.com`) dan ketersediaan API-nya.
- Hanya memproses postingan TikTok yang publik; postingan privat/terhapus bisa gagal.
- Cakupan pencarian dibatasi: maks 2 halaman komentar, 3 thread balasan, 10 preset.
- Balasan komentar hanya diambil dari thread yang terdeteksi punya balasan.
- Jika salah satu sumber (komentar/bio/balasan) gagal, hasil tetap keluar dengan `partial: true`.
- Link preset bisa kedaluwarsa/dihapus pemiliknya; hormati kredit kreator dan gunakan sesuai ketentuan.
