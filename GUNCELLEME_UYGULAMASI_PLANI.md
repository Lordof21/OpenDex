# "Güncellemeler" uygulaması — uçtan uca ürün ve teknik plan

> **Güncel durum (2026-12-04): UYGULANDI — kapsam "yalnız bilgilendirme".** Kullanıcı kararıyla OpenDeX **hiçbir şey indirmez ya da kurmaz**;
> yalnız yeni sürüm var mı söyler. Bu yüzden **Faz 2 (indirme/doğrulama) ve Faz 3 (imza, kurulum yürütücüsü, geri alma, "çıkarken kur") yapılmadı**;
> aşağıdaki §6'nın imza/indirme katmanları, §8.2-8.4 (Rust `update.rs`, yardımcı süreç, sonuç işareti) ve §9'daki Faz 2-3 satırları **kapsam dışıdır**
> (yalnız ileride kurulum istenirse başlangıç noktası olarak durur). Yapılanlar: Faz 0 (sürüm tek kaynağı + eşitlik testi) ve Faz 1 (denetim, pencere,
> 11 hata kodu, sürüm notları, ayarlar, ilk açılış bildirimi, masaüstü simgesi + nokta, toast, Ayarlar › Hakkında, belgeler). K1-K9: önerilen yönde.
> Önceki durum notu: yalnız plan idi. Hedef: OpenDeX içinde, Dosyalar ve OpenDeX Ayarları gibi yerleşik bir uygulama olarak
> GitHub sürümlerini denetleyen, yenisi varsa gösteren, internet yoksa ya da başka bir şey ters giderse **neyin ters gittiğini dürüstçe söyleyen**
> ve (karar verilirse) güncellemeyi güvenle kuran bir uygulama.
> Okuyucu: proje sahibi (karar verecek) ve bunu uygulayacak mühendis.

---

## 0. Tek sayfada özet

| | |
|---|---|
| **Ne** | `com.opendex.updates` — "Güncellemeler" adlı, yalnız ön yüzde yaşayan (Dosyalar gibi) tek örnekli yerleşik uygulama penceresi |
| **Nereden bakar** | `GET https://api.github.com/repos/Lordof21/OpenDex/releases/latest` — **arka uçtan** (tarayıcı CSP'si zaten yalnız `127.0.0.1:8710`'a izin veriyor) |
| **Ne gösterir** | Güncel / yeni sürüm var / denetleniyor / indiriliyor / kurulmaya hazır / hata (8 ayrı hata türü) — her durumda **son bilinen bilgiyi** korur, ekran asla boş kalmaz |
| **Kimi rahatsız etmez** | Sessiz denetim, sürüm başına en fazla bir bildirim, "Bu sürümü atla", telefon oturumu açıkken kendiliğinden kurmaz |
| **Önerilen sıra** | **Faz 0** sürüm tek kaynağı → **Faz 1** denetle + göster + hata durumları → **Faz 2** indir + doğrula → **Faz 3** imza + kur + geri alma |
| **En önemli karar** | Faz 3'teki "tek tıkla kur", yönetici hakkıyla kod çalıştırmak demektir. **İmza olmadan açmamayı** öneriyorum (bkz. §6, §12-K3) |
| **Gizlilik bedeli** | `INSTALL.md` ve `SECURITY_MODEL.md` bugün "güncelleme denetimi yok" diyor; bu söz değişecek. Bunu sessizce yapmıyoruz (bkz. §7) |

---

## 1. Bulgular — bugün ne var, ne yok

Hepsi bu oturumda koddan ve canlı API'den doğrulandı.

### 1.1 Güncelleme altyapısı yok
- Depoda güncelleyici, sürüm denetimi ya da "yeni sürüm" kavramı yok (`updater|releases/latest|app_version` taraması: yalnız `scripts/release_github.py` ve README'ler çıkıyor).
- **Arayüzde sürüm numarası hiçbir yerde gösterilmiyor.** Sürüm yalnız arka uçta (`FastAPI(version="0.9.3")`, `main.py:1223`) ve 5 ayrı dosyada **elle eşit tutuluyor**: `backend/pyproject.toml`, `main.py`, `frontend/package.json`(+lock), `src-tauri/Cargo.toml`(+lock), `tauri.conf.json` (`docs/BUILD_AND_RELEASE.md` adım 2: "kept equal by hand today"). Güncelleyicinin doğruluğu "şu an hangi sürümdeyim"e bağlı olduğundan bu bir **ön koşul** (Faz 0).

### 1.2 Gizlilik sözü
- `docs/INSTALL.md:77`: *"OpenDeX makes **no** network calls of its own: no telemetry, no update check, no accounts."*
- `docs/SECURITY_MODEL.md:122`: *"No account, no cloud, no analytics, no crash reporter, no update check."*
- Bu, projenin bilinçli bir farkı. Güncelleme denetimi bunu **değiştirir**; dürüst yol: ayarı görünür kılmak, ilk karşılaşmada tek seferlik açıklama göstermek, belgeleri aynı değişiklikte düzeltmek (§7).

### 1.3 Ağ mimarisi
- `tauri.conf.json` CSP `connect-src` yalnız `127.0.0.1:8710`, `ws://127.0.0.1:8710`, `ipc.localhost`. Yani ön yüz GitHub'a **doğrudan gidemez** (ve gitmemeli). Ağ çağrısı arka uçta olur — `adb_setup.py` bunun yerleşik emsali (Google'dan platform-tools indirir, boyut + SHA-1 doğrular, aşamalı ilerleme, hata kodları, iptal).
- Arka uçta `httpx>=0.27` zaten bağımlılık (`pyproject.toml:28`); `httpx.MockTransport` ile ağsız test edilebilir. `release_github.py` içindeki not, bu makinede arada `unable to get issuer certificate` görüldüğünü söylüyor (certifi ile aşılıyor) — **TLS hatası gerçek bir senaryo**, hata tablosunda ayrı satırı var.

### 1.4 Kurulum biçimleri
| Biçim | Nerede | Yönetici? | Yerinde güncelleme |
|---|---|---|---|
| **MSI** | `C:\Program Files\OpenDeX` (bu makinede kurulu, sürüm **0.1.0**) | **Evet** — WiX `InstallScope="perMachine"` | `UpgradeCode` sabit, `MajorUpgrade AllowDowngrades="yes"` → aynı MSI akışıyla yükseltme çalışır, geri alma MSI'ın kendisinde |
| **Taşınabilir zip** | kullanıcının seçtiği klasör (`OpenDeX/opendex.exe`, `opendex-backend.exe`, `vendor/`) | Klasöre bağlı | Çalışan exe'nin üzerine yazılamaz → yardımcı süreç gerekir |
| **Geliştirme** | `tauri dev` / `python -m app.main` | — | Kurulum **kapalı**, yalnız denetim (`restart_app` de dev'de `dev_session` döner) |

- Derlemeler **imzasız** (README: SmartScreen uyarır; `BUILD_AND_RELEASE.md`: "no installer has been code-signed"). Uygulama kendi indirdiği MSI'a Mark-of-the-Web koymaz → SmartScreen çıkmaz ama bu, doğrulamanın **bizim** işimiz olduğu anlamına gelir.

### 1.5 GitHub API — canlı ölçüm (2026-12-04)
- Depo **herkese açık**; `releases/latest` → `200`, anonim.
- Yanıtta `ETag`, `Cache-Control: public, max-age=60`, `X-RateLimit-Limit: 60` (saat başına, **IP başına** — ortak ağda kısıtlı).
- Her varlıkta **`digest: "sha256:…"`** alanı var (ayrıca `size`, `browser_download_url`) → ayrı bir SHA256SUMS.txt indirmeden hash bilinir; ikisi çapraz doğrulanabilir.
- Sürüm notu (`body`) **İngilizce Markdown**: `**New**/**Fixed**/**Other**` başlıkları, `**kalın**`, `` `kod` ``, madde işaretleri, SHA-256 kod bloğu. → güvenli bir Markdown alt kümesi çizicisi gerekir; başlık geleneği (`New / Faster / Fixed / Other`) bir **sözleşme** olarak korunmalı.
- `latest` uç noktası taslak ve ön-sürümleri (prerelease) döndürmez; "beta kanalı" için `GET /releases?per_page=10` gerekir.
- Koşullu istek (`If-None-Match`) `304` döner ve **hız sınırını tüketmez** → sık denetim ucuz.

### 1.6 Uygulama (pencere) kalıbı — ne nereye bağlanıyor
Dosyalar (`com.opendex.files`) ile kıyaslayınca yeni yerleşik bir uygulama şu noktalara dokunur:

| Nokta | Dosya |
|---|---|
| Pencere türü, boyut, `build…Window`, `is…Window` | yeni `frontend/src/window/updatesWindow.js` (`filesWindow.js` örnek) |
| "Arka ucu olmayan pencere" kararı | `window/frontendOnly.js` (tek karar noktası — buraya eklenir) |
| Açma, tek örnek, öne getirme | `window/store/lifecycleSlice.js` `openWindow` (`isFilesPackage` satırının yanı) |
| Yerleşik uygulama listesi, ad çözümü | `desktop/appRegistry.js` (`BUILTIN_SYSTEM_APPS`, `getCachedApp`, `resolveAppDisplayName`, `mergeWithBuiltins` filtresi) |
| Masaüstü "OpenDeX Sistem Araçları" kümesi | `desktop/Desktop.jsx` (`CURATED_ESSENTIAL_CATEGORIES` + `DEFAULT_FALLBACK_APPS`) |
| Başlatıcıda "sistem" etiketi | `taskbar/launcher/launcherModel.js` (`SYSTEM_APP_PKGS`) |
| Simge | `ui/AppIcon.jsx` (`ArtIcon` + yeni sanat dosyası) |
| Pencere içeriği | `window/WindowFrame.jsx` içindeki `isFilesWindow` dalı gibi yeni dal |

OpenDeX Ayarları ise pencere değil, `systemStore.settingsOpen` paneli — bu yüzden "Dosyalar gibi" dediğin kalıp pencere kalıbı; Ayarlar'a yalnız küçük bir **Hakkında** satırı eklenir (§5.6).

### 1.7 Tauri tarafı
- `restart.rs`: `shutdown_backend` (arka uca kendi kapanmasını söyler, 8 sn bekler, gerekirse öldürür) → `app.restart()`. Kurulum için aynı kapanış yolu kullanılır; **yeni olan yalnızca** "kapandıktan sonra kimin ne yapacağı".
- `tray.rs`: menüde yalnız Göster/Gizle ve Çıkış. Buraya "Güncellemeleri denetle" eklenebilir.
- `capabilities/default.json`: `shell:allow-execute` yalnız sidecar'a izinli → kurulum yürütücüsü ya **yeni bir Tauri komutu** (izin gerekmez, `restart_app` gibi) ya da dar bir izin olarak eklenir.

---

## 2. Ürün ilkeleri (bunlardan taviz verilmez)

1. **Kullanıcı kontrolü:** hiçbir şey sormadan kurulmaz. Denetim sessiz olabilir; kurulum her zaman bir tıkla başlar.
2. **Oturumu bozmaz:** telefonla bağlıyken (pencereler açık, ses akıyor) "şimdi kur" açıkça ne olacağını söyler; "çıkarken kur" her zaman sunulur.
3. **Dürüst durum:** "denetleniyor" yerine ne olduğunu, ne zaman denendiğini, ne yapılabileceğini söyler. "Bağlantı yok" ile "GitHub yanıt vermiyor" ile "çok sık denedin" **aynı mesaj değildir**.
4. **Son bilineni gösterir:** çevrimdışıyken boş ekran yok; "Son denetim: dün 21:14 — OpenDeX güncel" görünür.
5. **Rahatsız etmez:** sürüm başına en fazla bir bildirim; atlanan sürüm bir daha çıkmaz (daha yenisi çıkana dek).
6. **Güvenli varsayılan:** doğrulanamayan dosya asla çalıştırılmaz, diskte bırakılmaz.
7. **Geri alınabilir:** kurulum başarısız olursa eski sürüm çalışır durumda kalır ve **nedenini** söyler.
8. **Kendi kendini açıklar:** her yerde "sürüm kaç, nerede kurulu, hangi biçim" görünür.

---

## 3. Kullanıcı yolculukları

| # | Senaryo | Beklenen deneyim |
|---|---|---|
| J1 | Yeni sürüm yok | Güncellemeler'i açar: büyük ✓, "OpenDeX güncel · 0.9.3", "Son denetim: 3 dk önce", [Şimdi denetle] |
| J2 | Yeni sürüm var (sessiz keşif) | Açılıştan ~30 sn sonra denetim → masaüstü **Güncellemeler** simgesinde küçük nokta + tek seferlik toast "OpenDeX 0.9.4 hazır — Görüntüle". Tıklayınca uygulama açılır |
| J3 | Yeni sürüm var (pencerede) | Hero: "0.9.4 hazır · 12 Kas · 46 MB" + [İndir] + [Sonra] + [Bu sürümü atla]; altta sürüm notları |
| J4 | İnternet yok | Hero amber: "İnternet bağlantısı yok" + "Son bilinen: 0.9.3 güncel (dün)" + [Tekrar dene]. Bağlantı gelince (`online` olayı / pencere odaklanınca) **kendiliğinden** yeniden dener |
| J5 | GitHub sınırı | "Çok sık denetlendi — 14:32'de tekrar denenebilir" (sayaç), kırmızı değil nötr |
| J6 | İndirme yarıda kesilir | İlerleme çubuğu donar → "Bağlantı koptu. İndirme kaldığı yerden sürecek" → ağ gelince `Range` ile **devam eder** |
| J7 | Doğrulama başarısız | "İndirilen dosya doğrulanamadı; silindi" + [Tekrar indir] + [Sürüm sayfasını aç] |
| J8 | Kurulmaya hazır, telefon bağlı | Onay: "3 pencere kapanacak (telefondaki uygulamalar telefonda kalır). Şimdi kur / **Çıkarken kur** / Vazgeç" |
| J9 | Kurulum sonrası ilk açılış | Toast "0.9.4'e güncellendi ✓ — Yenilikleri gör"; kurulum başarısızsa "Güncelleme kurulamadı: yönetici izni verilmedi" |
| J10 | Geliştirici / dev oturumu | Denetim çalışır, [Kur] yerine "Geliştirme oturumunda kurulum kapalı" |
| J11 | Üç sürüm atlamış | Notlar **birikimli**: "0.9.4, 0.9.5, 0.9.6 — arada neler değişti" tek akışta |

---

## 4. Durum makinesi (arka uç, tek gerçek kaynak)

```
idle ──check──► checking ──► uptodate
                    │  └───► available ──download──► downloading ──► verifying ──► ready ──apply──► applying
                    └─────► error{stage:check}            │ cancel→available    └► error{stage:verify}     └► (uygulama kapanır)
                                                          └► error{stage:download, resumable}
```
- `error` her zaman `{stage, code, detail, retry_at?}` taşır ve **son başarılı sonucu silmez** (`last_ok`).
- Yeniden başlatmada durum: `ready` ise dosya doğrulanıp yeniden `ready`; yarım `.part` varsa `available` + "devam edebilir".
- `applying` geri dönüşsüz; sonucu bir **işaret dosyası** bildirir (§8.4).

---

## 5. Tasarım

Dil: Dosyalar/Ayarlar ile aynı — semantik Tailwind belirteçleri (`bg-muted/30`, `border-border/70`, `text-muted-foreground`), `rounded-2xl` kartlar, `Chip`, `Callout` (Ayarlar'daki `controls.jsx` parçaları `ui/`ya taşınıp paylaşılır), kendi kendine uyum eden düzen (Dosyalar'daki `useContainerSize/useLayoutMode`: geniş ≥ 720, dar < 560). **Yalnız transform/opacity** animasyonu (bellek kuralı: layout animasyonu yok).

### 5.1 Pencere
- Varsayılan 760×560, en az 420×480. Tek örnek; ikinci açış öne getirir. Konum/boyut hatırlanır (`getSavedAppGeometry`).
- Başlık: "Güncellemeler". Başlık çubuğunda yalnız standart pencere düğmeleri.

### 5.2 Yerleşim (geniş)

```
┌ Güncellemeler ─────────────────────────────────────────── ─ □ ✕ ┐
│ ┌──────────────────────────────────────────────────────────────┐ │
│ │ [ikon]  OpenDeX 0.9.4 hazır                       [ İndir ]   │ │  ← HERO (durum kartı)
│ │         12 Kasım 2026 · 46 MB · Kurulu: 0.9.3                 │ │
│ │         [Sonra]  [Bu sürümü atla]            Son denetim 3 dk │ │
│ └──────────────────────────────────────────────────────────────┘ │
│  Yenilikler                                  İngilizce · GitHub'dan│
│  ▾ New                                                           │
│    • No adb on the computer? …                                   │
│  ▸ Faster      ▸ Fixed (6)      ▸ Other                          │  ← sürüm notları (akordeon)
│  ───────────────────────────────────────────────────────────── │
│  Ayarlar                                                         │
│  Güncellemeleri kendiliğinden denetle        [●]                 │
│  Ön sürümleri de göster                      [ ]                 │
│  Atlanan sürüm: 0.9.4                    [Atlamayı kaldır]       │
│  ───────────────────────────────────────────────────────────── │
│  Sürüm 0.9.3 · MSI (Program Files) · [GitHub'da aç] [Sürüm geçmişi]│
└──────────────────────────────────────────────────────────────────┘
```
Dar düzen: tek sütun, aynı sıra; hero düğmeleri tam genişlik.

### 5.3 Hero durumları (görünüm modeli saf bir fonksiyon: `heroModel(snapshot) → {tone, icon, title, detail, actions[]}` — test edilebilir)

| Durum | Ton | Başlık | Birincil eylem |
|---|---|---|---|
| checking (ilk) | nötr, iskelet | "Denetleniyor…" | — |
| uptodate | success | "OpenDeX güncel" | Şimdi denetle |
| available | primary | "OpenDeX {v} hazır" | İndir |
| downloading | primary | "İndiriliyor… 18,4 / 46 MB · 3,1 MB/sn · ~9 sn" | İptal |
| verifying | primary | "Doğrulanıyor…" | — |
| ready | success | "{v} kurulmaya hazır" | Şimdi kur · Çıkarken kur |
| applying | nötr | "Kuruluyor — OpenDeX yeniden açılacak" | — |
| error | warning/danger (türe göre) | tablo §5.4 | türe göre |
| dev | nötr | "Geliştirme oturumu" | Şimdi denetle |

İlerleme çubuğu: gerçek MB (adb kurulumundaki `installPercent` gibi tek çubuk; indirme %4–88, doğrulama %90, hazır %100). Ekran okuyucu için `role="progressbar"` + `aria-valuenow`; durum değişince `aria-live="polite"`.

### 5.4 Hata tablosu (isteğin çekirdeği — her satır ayrı kod, ayrı metin, ayrı eylem)

| `code` | Neden (arka uç nasıl ayırt eder) | Kullanıcıya söylenen | Eylem |
|---|---|---|---|
| `offline` | `socket.gaierror` / `ConnectError` / ağ yok | **İnternet bağlantısı yok.** Son bilinen: {durum}. | Tekrar dene · (ağ gelince otomatik) |
| `unreachable` | DNS çözülüyor ama bağlanılamıyor / `ConnectTimeout` | GitHub'a ulaşılamıyor — bağlantını ya da güvenlik duvarını kontrol et | Tekrar dene · Sürüm sayfasını aç |
| `timeout` | `ReadTimeout` | GitHub çok geç yanıt veriyor | Tekrar dene |
| `tls` | `ssl.SSLCertVerificationError` | Güvenli bağlantı kurulamadı. Bilgisayarının saatini, VPN/proxy ve antivirüs ayarlarını kontrol et | Tekrar dene · Ayrıntı |
| `proxy_auth` | HTTP 407 | Ağın proxy kimlik doğrulaması istiyor | Ayrıntı |
| `rate_limited` | 403/429 + `X-RateLimit-Remaining: 0` | Çok sık denetlendi. {HH:MM}'de tekrar denenebilir | (geri sayım) |
| `server_error` | 5xx | GitHub şu an sorun yaşıyor | Tekrar dene · githubstatus.com |
| `not_found` | 404 | Sürüm bilgisi bulunamadı (depo taşınmış ya da henüz sürüm yok) | Sürüm sayfasını aç |
| `bad_response` | JSON bozuk / etiket ayrıştırılamadı | GitHub beklenmeyen bir yanıt verdi | Tekrar dene |
| `no_asset` | sürümde bu bilgisayara uygun varlık yok | Bu sürümde bu bilgisayar için dosya yok | Sürüm sayfasını aç |
| `disk_full` / `disk_write` | `OSError` | Yeterli yer yok ({gerekli} MB gerekli) | Klasörü aç |
| `size_mismatch` / `checksum` | boyut ya da SHA-256 uyuşmaz | İndirilen dosya doğrulanamadı; silindi | Tekrar indir |
| `signature` (Faz 3) | imza geçersiz/eksik | Bu sürümün imzası doğrulanamadı — **kurulmadı** | Sürüm sayfasını aç |
| `blocked` | dosya indirilirken silindi (antivirüs) | Bir güvenlik yazılımı dosyayı engellemiş olabilir | Tekrar indir · Elle indir |
| `install_declined` | UAC iptal / MSI `1602` | Kurulum iptal edildi — OpenDeX eski sürümle devam ediyor | Tekrar dene |
| `install_failed` | MSI `1603` vb. | Kurulum tamamlanamadı (kod {n}) | Günlüğü aç · Elle indir |
| `folder_readonly` | portable klasör yazılamaz | Bu klasöre yazılamıyor — yeni sürümü elle indir | Klasörü aç · Sürüm sayfasını aç |

Kurallar: (a) "çevrimdışı" tespiti için **üçüncü taraf ping yok** — yalnız GitHub'a yapılan denemenin sonucu sınıflanır (gizlilik); `navigator.onLine` sadece "ne zaman yeniden denenir" ipucudur. (b) Her hata metni "ne oldu + ne yapabilirim" içerir, teknik ayrıntı katlanır bir satırdadır (kopyalanabilir). (c) Yeniden deneme geri çekilmesi: 15 dk → 1 sa → 6 sa; elle "Tekrar dene" bunu sıfırlar.

### 5.5 Sürüm notları
- Arka uç `body`'yi **ham** yollar; çizici ön yüzdedir. Küçük, bağımlılıksız, **HTML üretmeyen** bir alt küme: başlık, kalın, `kod`, madde, kod bloğu, köprü (yalnız `https://`, `openExternal` ile). Bilinmeyen sözdizimi düz metin.
- `**New / Faster / Fixed / Other**` başlıkları akordeon bölümlerine ayrılır; tanınmazsa tek blok. Son "SHA-256" bloğu ve lisans satırı **gizli "Teknik" bölümüne** gider.
- "İngilizce · GitHub'dan" rozeti (notlar çevrilmez, dürüst olalım).
- Birikimli görünüm (J11): `GET /releases?per_page=10` ile atlanan sürümler; en yeni üstte.
- İsteğe bağlı, küçük, değerli: gövdede `<!-- opendex:security -->` işareti → hero'da "Güvenlik güncellemesi" rozeti ve bildirimde daha belirgin ton.

### 5.6 Girişler (keşfedilebilirlik, rahatsız etmeden)
1. **Masaüstü simgesi** (Sistem Araçları kümesi) + başlatıcı arama. Güncelleme varken simgede küçük nokta.
2. **Ayarlar › Sistem › Hakkında** satırı: "OpenDeX 0.9.3 · Güncel / Yeni sürüm var" + [Güncellemeler'i aç]. (Bugün sürümü gösteren **tek** yer olacak.)
3. **Sistem tepsisi menüsü**: "Güncellemeleri denetle".
4. **Toast**: sürüm başına bir kez; "Görüntüle" / "Sonra".
5. Görev çubuğuna **sabitleme yok** (açıkken zaten görünür); rozet, masaüstü simgesi ve Ayarlar satırında.

### 5.7 Simge
`AppIcon` içindeki `ArtIcon` ailesine uygun yeni sanat (yuvarlak ok + aşağı ok, mevcut `filesArt/settingsArt` renk dili). İki varyant: normal, "yeni sürüm var" noktalı. Sanat dosyasını sen görüp onaylarsın (görsel kontrol bende yapılmaz).

---

## 6. Güvenlik modeli (burada kaliteyi ayıran yer)

**Saldırı yüzeyi:** güncelleyici = ağdan gelen dosyayı (MSI → yönetici hakkıyla) çalıştıran kod. Bu uygulamadaki en yüksek riskli yetenek olur.

Katmanlar:
1. **Yalnız HTTPS**, TLS doğrulaması kapatılamaz; ana makine izin listesi: `api.github.com`, `github.com`, `*.githubusercontent.com` (yönlendirme hedefleri — gerçek hedef alan adları Faz 2'de ölçülür), en çok 3 yönlendirme, https→http yönlendirmesi reddedilir.
2. **Boyut tavanı:** indirme, API'nin bildirdiği `size`'ı (ve mutlak tavan, ör. 500 MB) aşarsa kesilir.
3. **SHA-256:** API'nin `digest` alanı **ve** SHA256SUMS.txt çapraz kontrol edilir; ikisi tutmazsa reddedilir.
4. **Dürüst sınır:** 1-3 aynı hesaptan gelir; GitHub hesabı ele geçirilirse hepsi birlikte sahte olur. Bu katmanlar bozulmaya/CDN sorunlarına karşı korur, **hesap ele geçirilmesine karşı korumaz.**
5. **Gerçek koruma = ayrık imza (Faz 3):** bakımcının çevrimdışı anahtarıyla `SHA256SUMS.txt` imzalanır (`.minisig`), **açık anahtar uygulamaya gömülür**, doğrulama **Rust'ta, kurulumdan hemen önce** yapılır (arka uç Python'u ele geçirilmiş olsa bile son kapı). Öneri: minisign biçimi (Tauri'nin kendi imza aracı da bu ekosistem; küçük, bağımsız bir doğrulama crate'i yeterli) — **biçimi ve crate'i Faz 3 başında doğrula**.
6. **Anahtar yönetimi:** özel anahtar depoda **asla**; `release_github.py` imzayı yerel anahtarla üretir, yoksa **imzasız sürümü "otomatik kurulabilir" işaretlemez**. Anahtar kaybı/devri için belgelenmiş prosedür (yeni açık anahtar = eski sürümlerin güncellemeyi reddedeceği bir kırılma; bu yüzden anahtar bir kez, dikkatle üretilir).
7. **Kurulum yalnız doğrulanmış dosya yolundan:** arka uç dosya yolunu değil, `~/.opendex/updates/<sürüm>/` içindeki **beklenen adı** verir; Rust yolu kendi kökünden yeniden çözer (yol gezinmesi yok).
8. **Sürüm düşürme yok:** yalnız kurulu sürümden **büyük** sürüm teklif edilir (MSI `AllowDowngrades=yes` olduğu için bu denetim bizim işimiz).
9. **Gönderilen veri:** yalnız `User-Agent: OpenDeX/<sürüm>` (+ IP, ağın doğası gereği). Cihaz kimliği, işletim sistemi dökümü, kullanım verisi **yok**.

Resmî Tauri güncelleyici eklentisi (`tauri-plugin-updater`) imza + `latest.json` + kurulum modlarını hazır verir (araştırma: `createUpdaterArtifacts`, `plugins.updater.windows.installMode = passive`, kamu anahtarı yapılandırmada) ama: taşınabilir zip'i **desteklemez** (MSI/NSIS indirir), hata sınıflaması bizim istediğimiz ayrıntıda değil, `latest.json` yayın akışına eklenmeli, dev ve portable denetimi için yine kendi kodumuz gerekir. → **Karar K8** (öneri: denetim/indirme/doğrulama bizim, kurulum yürütücüsü ince bir Rust komutu; imza biçimi minisign uyumlu).

---

## 7. Gizlilik ve "güncelleme denetimi yok" sözü

- Ayar: `update_check_enabled` (`ProjectSettings`, **varsayılan: açık**), `update_channel` (`stable|beta`, varsayılan `stable`). Ortam: `OPENDEX_UPDATE_CHECK=0` (kurumsal/çevrimdışı kurulumlar için tek satırla kapatma).
- **İlk karşılaşma:** güncellemeden sonraki ilk açılışta, mevcut `NoticeDialog` altyapısıyla **tek seferlik** açıklama: *"OpenDeX artık yeni sürümleri GitHub'dan denetleyebiliyor. Yalnızca sürüm numarası sorulur; kimliğin ya da kullanım verin gönderilmez. İstersen kapatabilirsin."* [Açık kalsın] [Kapat]. (`firstRunNotices.js` bugün `android_id` anahtarlı; bu bildirim **cihazdan bağımsız** olduğundan ayrı bir anahtar ister.)
- Aynı değişiklikte **belgeler düzeltilir**: `INSTALL.md:77`, `SECURITY_MODEL.md:122`, `docs/FAQ.md`, README gizlilik cümleleri ("no update check" → "yalnız sürüm numarasını GitHub'dan sorar; kapatılabilir").
- Kapalıyken: hiçbir ağ isteği yok; Güncellemeler penceresi yine açılır, "Otomatik denetim kapalı" der ve **elle** denetletir.

---

## 8. Teknik mimari

### 8.1 Arka uç — `backend/app/updates/`
| Dosya | Sorumluluk |
|---|---|
| `version.py` | `APP_VERSION` (tek kaynak), `parse()/compare()` (yarı-semver: `0.9.3`, `v0.9.4`, `-beta.1`; ayrıştırılamayan → `bad_response`) |
| `github.py` | `httpx` istemcisi: ETag/`If-None-Match`, `User-Agent`, zaman aşımı (bağlan 6 sn / oku 12 sn), **hata sınıflayıcı** (§5.4 tablosunun kodu burada üretilir), yönlendirme/host kısıtı |
| `service.py` | `UpdateService`: durum makinesi (§4), zamanlayıcı (açılıştan ~30 sn sonra + 24 saatte bir ± jitter, geri çekilme), önbellek, indirme/iptal/devam, doğrulama, olay yayını |
| `install_kind.py` | `msi` / `portable` / `dev` ayrımı (yürütülen exe yolu + Program Files + uninstall kaydı/`UpgradeCode`), kurulum yapılabilir mi + **neden yapılamaz** |
| `store.py` | `~/.opendex/settings.db` içinde `update_state` (son başarılı sonuç, `last_checked_at`, ETag, atlanan sürüm, `last_seen_version`) |
| `app/api/v1/endpoints/updates.py` | uçlar aşağıda |

Uçlar (`/api/updates*`, adb kalıbı: işlemi başlatan çağrılar anında döner, ön yüz durumu okur):
- `GET /api/updates` → anlık görüntü: `current`, `install_kind`, `state`, `latest{version, published_at, notes_md, html_url, prerelease, security, asset{name,size,sha256}}`, `between[]`, `last_checked_at`, `last_ok_at`, `error{stage,code,detail,retry_at}`, `download{received,total,bytes_per_s}`, `settings`, `can_install`, `install_blocked_reason`.
- `POST /check`, `POST /download`, `POST /download/cancel`, `POST /skip {version}`, `POST /unskip`.
- Ayarlar mevcut `ProjectSettings` yolundan (Ayarlar'da da görünür): docgen/openapi/ekran görüntüsü fikstürleri yeniden üretilir.
- **Olay:** `update_available {version}` olay akışına (`connectEventStream`) basılır → masaüstü simgesi ve toast, **yoklama olmadan** güncellenir. Yoklama yalnız Güncellemeler penceresi açıkken ve indirme sürerken (adb'deki 250 ms kalıbı).

İndirme: `~/.opendex/updates/<sürüm>/<ad>.part` → doğrulanınca yeniden adlandırılır; `Range` ile devam; eski sürüm klasörleri başarılı kurulumdan sonra ve her açılışta (en yeni 1 hariç) silinir; disk alanı önceden denetlenir.

### 8.2 Rust — `src-tauri/src/update.rs` (Faz 3)
- `apply_update(version, mode: "now" | "on_exit")` komutu: dev'de `dev_session` döner (`restart.rs` emsali) → imzayı doğrular → `shutdown_backend` → **ayrık yardımcı süreç** başlatır → `app.exit(0)`.
- "Çıkarken kur": komut yalnız niyeti kaydeder; `tray` "Çıkış" ve normal kapanış yolları aynı yürütücüye bağlanır.

### 8.3 Kurulum yürütücüsü (yardımcı süreç)
- **MSI:** yardımcı, ana sürecin kapanmasını bekler → `msiexec /i <msi> /passive /norestart` (UAC burada çıkar) → bitince **sonucu işaret dosyasına yazar** ve OpenDeX'i yeniden başlatır (başarıda yeni, iptal/başarısızlıkta eski sürüm). MSI'ın kendi geri alması başarısız kurulumu temizler.
- **Taşınabilir:** yeni zip hazırlama klasörüne açılır (zip-slip denetimli, bellek/boyut tavanlı) → ana süreç kapanınca klasör `OpenDeX.old`'a taşınır, yenisi yerine konur, başlatılır; **ilk sağlıklı açılışa** (arka uç hazır işareti) kadar `.old` tutulur, açılmazsa **otomatik geri alınır**.
- Yazma izni yoksa (`folder_readonly`) kurulum teklif edilmez; "elle indir" yolu açılır.

### 8.4 Sonuç işareti
`~/.opendex/updates/last-result.json` `{from, to, outcome, code, at}` — yeni açılışta arka uç okur, ön yüz toast gösterir (J9), dosya silinir. Başarısızlık nedeni **kaybolmaz**.

### 8.5 Ön yüz — `frontend/src/updates/`
| Dosya | İçerik |
|---|---|
| `UpdatesApp.jsx` | pencere içeriği, düzen kipi, odak/klavye (Dosyalar kalıbı) |
| `UpdateHero.jsx`, `ReleaseNotes.jsx`, `UpdateSettings.jsx`, `AboutLine.jsx` | parçalar |
| `updatesStore.js` | zustand; anlık görüntü + `check/download/cancel/skip`; `run()` kalıbı (deviceHubStore) |
| `updatesApi.js` | uç çağrıları (`adbApi.js` boyutunda) |
| `updatesModel.js` | **saf**: `heroModel`, `errorCopy(code)`, `formatBytes/Speed/Eta`, `percent`, `noteSections(md)`, `shouldNotify` |
| `markdownLite.js` | güvenli alt küme ayrıştırıcı |
| `window/updatesWindow.js` | `UPDATES_KIND/PACKAGE`, `buildUpdatesWindow` |
Ek: `App.jsx` (olay → toast/rozet, ilk karşılaşma bildirimi), `Taskbar`/tepsi tarafında yalnız rozet, Tauri köprüsü (`apply_update`).

### 8.6 Çeviri
~70 yeni anahtar (`updates.*`), `npm run i18n:addkeys` ile **yalnız tr+en**; 18 dil bekleyen listesine (`docs/CEVIRI_MEMORY.md` satırı) eklenir. Commit öncesi hatırlatılır.

### 8.7 Yayın hattı (`scripts/`)
- `release_github.py`: (a) taslak/ön-sürüm bayrakları doğru kullanılır (zaten var), (b) Faz 3'te imza dosyası varlık olarak yüklenir, (c) sürüm notu şablonu: `New / Faster / Fixed / Other` + isteğe bağlı `<!-- opendex:security -->`.
- `docs/BUILD_AND_RELEASE.md`: sürüm adım listesi **kısalır** (Faz 0 tek kaynak) ve imza adımı eklenir.

---

## 9. Faz planı (her faz tek başına çıkarılabilir, her biri yeşil bırakılır)

| Faz | İçerik | Büyüklük | "Bitti" ölçütü |
|---|---|---|---|
| **0 — Temel** | `backend/app/version.py` tek kaynak; FastAPI ve `/api` sürümü buradan; **sürüm eşitlik testi** (tauri.conf, package.json, Cargo.toml, pyproject ile aynı); Ayarlar › Hakkında satırı (yalnız sürüm); `BUILD_AND_RELEASE.md` kısalır | S | 5 dosyada elle eşitleme gereksiz; test kırmızı olursa yayın durur |
| **1 — Denetle ve göster** | `github.py` + sınıflayıcı + `service` (indirme **yok**) + uçlar + pencere + masaüstü simgesi + 18 hata satırı + sürüm notları + ayarlar + ilk karşılaşma bildirimi + belge düzeltmesi. Kur düğmesi yerine **[İndirme sayfasını aç]** | L | §10 matrisi yeşil; J1-J5, J10-J11 elle doğrulandı |
| **2 — İndir ve doğrula** | `.part`/devam, ilerleme, SHA-256 çapraz kontrol, boyut tavanı, iptal, temizlik; "kurulmaya hazır" durumu; **dosyayı göster** (kurulumu kullanıcı yapar) | M | J6-J7; ağ kesme ve bozuk dosya testleri yeşil |
| **3 — İmza ve kur** | imza üretimi + gömülü açık anahtar + Rust doğrulama; `update.rs`; MSI ve portable yürütücü; "çıkarken kur"; sonuç işareti; otomatik geri alma | L | J8-J9; temiz makinede MSI ve zip ile gerçek yükseltme (§10.4) |

Önerim: **Faz 0+1 birlikte** çıkar (kullanıcıya hemen değer verir, risk düşük, ağ yan etkisi küçük), 2 ve 3 sonra. Faz 3, **temiz makinede gerçek yükseltme denenmeden** yayımlanmaz (BUILD_AND_RELEASE'in "what is not on record" uyarısı tam bu boşluktan söz ediyor).

---

## 10. Test ve doğrulama

### 10.1 Arka uç (pytest, `httpx.MockTransport` — gerçek ağ yok)
- `version`: `0.9.3 < 0.9.10`, `v` öneki, ön-sürüm sıralaması, çöp etiket, kurulu > en yeni (dev).
- `github`: tablo-güdümlü **her hata kodu** için sahte yanıt/istisna (`gaierror→offline`, `ConnectTimeout→unreachable`, `ReadTimeout→timeout`, `SSLCertVerificationError→tls`, 407, 403+kalan 0 → `rate_limited` + `retry_at`, 404, 500, bozuk JSON); `304` önbelleği; taslak/ön-sürüm süzme; varlık seçimi (msi/zip, yanlış mimari).
- `service`: durum geçişleri, "hata son başarılıyı silmez", geri çekilme, ayar kapalıyken **sıfır istek**, `update_available` olayı yalnız yeni sürümde, atlanan sürüm bildirilmez.
- İndirme: kesintiden devam, boyut aşımı, hash uyuşmazlığı dosyayı siler, disk dolu, iptal temizler.
- `install_kind`: MSI yolu / portable / dev tespiti.
- Üretilen belgeler: openapi, `REFERENCE.md`, route manifest fikstürü, ekran görüntüsü örnek verisi yeniden üretilir (geçen turdaki üç test).

### 10.2 Ön yüz (vitest + testing-library)
- `updatesModel`: her durum × her hata kodu → başlık/ton/eylemler (tablo-güdümlü); `formatBytes/Eta`; `noteSections` (New/Fixed ayrımı, tanınmayan başlık, SHA bloğu gizleme).
- `markdownLite`: **XSS**: `<script>`, `javascript:` köprüsü, HTML etiketi → düz metin; yalnız `https://` köprü.
- Bileşen: her hero durumu çizimi, çevrimdışıyken **son bilinenin** görünmesi, indirme ilerleme çubuğu erişilebilirlik özellikleri, atla/atlamayı kaldır, ayar anahtarları.
- Pencere: tek örnek, ikinci açışta öne gelir, `isFrontendOnlyWindow` true (arka uç çağrısı yapılmaz).
- Çeviri testi (anahtar eşleşmesi) zaten var.

### 10.3 Elle doğrulama listesi (görsel kontrolü sen yaparsın)
1. **Yeni sürüm gösterimi gerçek yayın olmadan:** `OPENDEX_UPDATE_FAKE_CURRENT=0.9.0` (yalnız debug/dev'de geçerli) → 0.9.3 "yeni" görünür; notlar ve boyut gerçek.
2. **Çevrimdışı:** ağ bağdaştırıcısını kapat → `offline`; aç → kendiliğinden toparlanır. Hosts dosyasına `api.github.com` kara delik → `unreachable`.
3. **Hız sınırı:** `OPENDEX_UPDATE_API_BASE` ile yerel sahte sunucu (403 + başlıklar) → `rate_limited` sayacı. Aynı sahte sunucu tüm hata kodlarını tek tek verir (geliştirici aracı; üretimde kapalı).
4. **TLS:** sahte sunucuya kendinden imzalı sertifika → `tls`.
5. Gerçek akış: **yayın öncesi taslak/ön-sürüm** ile (kimseye görünmeden) indirme → doğrulama → kurulum provası.

### 10.4 Faz 3 kabul provası (temiz Windows kullanıcı hesabı / sanal makine)
MSI kurulu 0.9.3 → 0.9.4; portable 0.9.3 → 0.9.4; UAC iptali; kurulum sırasında elektrik/ağ kesintisi benzetimi; portable klasör salt-okunur; başarısız açılışta geri alma; telefon bağlıyken "şimdi kur" ve "çıkarken kur". Sonuçlar `DEVICE_CHECKLIST.md`'ye işlenir.

---

## 11. Riskler

| Risk | Etki | Önlem |
|---|---|---|
| İmzasız otomatik kurulum | hesap ele geçirilirse tüm kullanıcılar etkilenir | Faz 3 imza şartı; imzasız → "elle indir" |
| MSI + çalışan uygulama (dosya kilidi), UAC | kurulum yarıda kalır/eski sürüm yok olur | yardımcı süreç + `last-result.json` + MSI geri alma + eski sürümle yeniden başlatma |
| Portable'da yarım değiştirme | uygulama açılmaz | `.old` yedek + sağlıklı açılış onayı + otomatik geri alma |
| Ortak IP'de GitHub sınırı (60/sa) | kampüs/ofis ağında hep `rate_limited` | ETag/304 (sınırı tüketmez), 24 sa aralık, geri çekilme, anlaşılır sayaç |
| Gizlilik algısı ("denetim yok" sözü) | güven kaybı | görünür ayar + tek seferlik açıklama + belge düzeltmesi + `OPENDEX_UPDATE_CHECK=0` |
| Sürüm bilgisi eşitsizliği | yanlış "yeni sürüm var" | Faz 0 tek kaynak + eşitlik testi |
| Yanlış etiketlenen yayın (taslak, ön-sürüm, notsuz) | yanlış teklif | `latest` yalnız kararlı; beta açıkça seçilir; not yoksa "Sürüm notu yok" |
| Bildirim yorgunluğu | kullanıcı kapatır | sürüm başına tek toast, atla, rahatsız etmeyen rozet |
| GitHub bağımlılığı (ülke engeli/kapalı) | denetim hiç çalışmaz | `unreachable` mesajı + **elle yol hep açık** (sürüm sayfası bağlantısı) |
| Çeviri borcu (~70 anahtar) | 18 dilde İngilizce yer tutucu | `CEVIRI_MEMORY.md` satırı, commit öncesi hatırlatma |

---

## 12. Senin vereceğin kararlar (önerimle)

| # | Soru | Öneri |
|---|---|---|
| **K1** | Denetim varsayılanı açık mı, kapalı mı? | **Açık + ilk açılışta tek seferlik açıklama** (kapatması tek tık). Kapalı varsayılan çoğu kullanıcıyı eski sürümde bırakır; sessiz açık ise sözünü bozar |
| **K2** | Uygulama içinde kurulum mu, yalnız indirme + yönlendirme mi? | Faz 1'de yalnız yönlendirme; kurulum Faz 3'te |
| **K3** | İmza olmadan "tek tıkla kur" olsun mu? | **Hayır.** İmzasız sürümde "indir + doğrula + elle kur" |
| **K4** | Beta/ön-sürüm kanalı? | Ayar olarak var, varsayılan kapalı (küçük maliyet, geliştiriciye faydalı) |
| **K5** | Ad: "Güncellemeler" / "OpenDeX Güncelleme" / "Sürümler"? | **Güncellemeler** (kısa; Dosyalar/Ayarlar ile tutarlı) |
| **K6** | Masaüstünde varsayılan simge? | Evet, Sistem Araçları kümesinde; görev çubuğuna sabitleme yok |
| **K7** | Açılışta otomatik denetim sıklığı? | Açılıştan ~30 sn sonra + açıkken 24 saatte bir |
| **K8** | `tauri-plugin-updater` mı, kendi uygulamamız mı? | **Kendi denetim/indirme, ince Rust kurulum komutu, minisign uyumlu imza** (portable + ayrıntılı hata + dev desteği için) |
| **K9** | Güvenlik güncellemesi işareti (`<!-- opendex:security -->`)? | Evet, ucuz ve kullanıcıya doğru ton verir |

---

## 13. Kapsam dışı (şimdilik)

macOS/Linux güncelleme yürütücüsü (denetim ve "sürüm sayfasını aç" çalışır; `dmg` için kurulum yok) · delta/fark güncellemeleri · arka planda **kendiliğinden** kurulum · telefon tarafı (daemon jar'ı) güncelleme akışı (jar zaten uygulamayla birlikte gelir ve her bağlanışta itilir) · sürüm notlarının çevirisi · crash/telemetri raporu · yetkili sunucu (CDN) — GitHub yeterli.

---

## 14. Uygulamaya başlarken ilk adımlar (onaydan sonra)

1. K1-K9'u yanıtla (özellikle K1, K3, K8).
2. Faz 0 → kısa, kendi başına çıkar; sonra Faz 1.
3. Her fazda: testler yeşil → CHANGELOG → belgeler → `CEVIRI_MEMORY.md`; **commit yalnız sen isteyince**, `opendex-tools.jar` hariç.
