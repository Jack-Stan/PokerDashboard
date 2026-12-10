# vendor

One third-party file, vendored so the app runs offline with no build step and no network.

| Item | Value |
|---|---|
| File | `vue.global.prod.js` |
| Package | `vue` |
| Version | 3.5.47 (pinned; never upgrade after the 15 December freeze) |
| Source | npm registry, `npm pack vue@3.5.47`, file `package/dist/vue.global.prod.js` |
| Tarball integrity | `sha512-eb2WX28Y895u9wSVVDXr5pvipHb3U8wSvYqoT5UUqG5idmNjT169BDnhigOfkEP+zI6nDVnhHqZgrERpJ90M0w==` (matches the registry's `dist.integrity`) |
| File size | 174,794 bytes |
| SHA-256 of the file | `1B419F3D6630A59DEDF1151E1F391CDB368FBF54EB1E0D6FAC6A7261E948E96F` |
| Licence | MIT, see `LICENSE-vue.txt` |
| Downloaded | 2026-12-09, with Stan's yes |

To check the file on any PC:

```powershell
(Get-FileHash vendor\vue.global.prod.js -Algorithm SHA256).Hash
```
