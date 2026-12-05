# Tauri PiP — kullanıcı iş akışları, kod denetimi ve görüntü kalitesi raporu

> Tarih: 2026-11-11 · Durum: **yalnız araştırma — koda dokunulmadı.** · Kapsam: `/?pip=<id>` ile açılan Tauri PiP penceresi (`PipApp`), onu açan/yöneten ana pencere kodu, Tauri kabuğu (`src-tauri`).
> Kanıt kaynağı: kod okuma + **gerçek bir çalıştırmanın backend günlüğü** (v0.9.2 taşınabilir paket, `OpenDeX_0.9.2_windows-x64_portable\OpenDeX\logs\opendex-20261111.log`, 20:21–20:23) + uygulamanın kendi fonksiyonlarıyla repo dışında yapılan bir boyut hesabı. Cihazda yeni bir deneme **yapılmadı**; "doğrulanmadı" yazan yerler koddan çıkarımdır.

---

## 0. Yönetici özeti

| # | Bulgu | Ciddiyet | Kesinlik |
|---|---|---|---|
| **1** | **PiP kapanınca backend de kapanıyor** (her kapanış yolunda: "Telefona aktar", "Masaüstüne geri al", "Workspace'e gönder", "Kapat", Alt+F4). `src-tauri/src/main.rs` her pencerenin `Destroyed` olayında backend'i kapatıyor; yalnız ana pencerede olmalı. | **P0** (paketli sürümde PiP fiilen kullanılamaz; "Geri al" paneli bu yüzden hiç çıkmadı) | **Kesin** — günlükte saniye saniye görülüyor |
| **2** | **PiP açılışında akış yanlış boyutta isteniyor** ve bir daha düzeltilmiyor → görüntü kutuya 1:1 oturmuyor (piksel ızgarasına hizalanmıyor, kenarlarda boşluk/yeniden örnekleme) → "hafif kalite kaybı". | **P1** | **Yüksek** — günlükteki sayı koddaki sabitle birebir örtüşüyor; görsel doğrulama kullanıcıda (§4.7) |
| 3 | Pencere yöneticisi kısayolları PiP'te **ölü tuş**: telefona da gitmiyor, uygulanmıyor da (Ctrl+W, Ctrl+M, **Ctrl+G**, Ctrl+Shift+F, Alt+Tab, Win+Ok, Ctrl+K…). | P2 | Kesin (koddan) |
| 4 | Küçük eksikler: PiP'te toast yok, "Sayfayı yenile" yok, ana pencerede PiP açıkken Hub/başlık yok, Esc tam ekrandan çıkarmaz, test boşlukları. | P3 | Koddan |

Bir cümleyle: **PiP'in iş akışlarının çoğu kod olarak sağlam ve test edilmiş; ama paketli sürümde kabuğun tek satırlık bir koşulu bütün PiP deneyimini "pencere kapanınca uygulama ölür"e çeviriyor, ve akış boyutu ilk istekte DeX penceresinin başlık sabitleriyle tahmin edildiği için PiP hafif yumuşak görünüyor.**

---

## 1. PiP nedir, kaç türü var?

| Tür | Nasıl açılır | Ayrı JS dünyası mı | Bu raporda |
|---|---|---|---|
| **Tauri PiP** (`os-window-<id>`) | Başlık/Hub "PiP" → `new WebviewWindow(url: /?pip=<id>&pin=…, decorations:false)` (`titlebar/useOsWindowController.js:41`) | **Evet** — kendi store'u, kendi olay akışı; ana pencereyle yalnız Tauri olayları (`pip/pipBridge.js`) | **Ana konu** |
| Workspace görev PiP'i (`ws-pip-<id>`) | `workspacePip/workspacePipHost.js:64` (`/?wspip=`) | Evet | Yalnız Bulgu 1 etkisi (aynı kabuk koşulu) |
| Tarayıcı Document-PiP / `window.open` | Tauri yokken | Hayır (portal) | Kapsam dışı |

Kullanıcının "pipe aldım" dediği şey: Tauri PiP.

**Mimari kısaca:** PiP penceresi kendi başına bir React uygulaması (`PipApp.jsx`): kendi başlığı + 8 yeniden-boyutlandırma tutamacı + `VideoCanvas`. Pencereyi başka yere götüren eylemler ("Telefona aktar", "Workspace'e gönder", "Kapat") PiP'te çalışmaz; ana pencereye `opendex:pip-command` olayı olarak gider ve **ana pencere DeX'teki tıklamayla aynı kodu çalıştırır** (`pip/usePipHost.js`). Hub'dan değişen kalıcı ayarlar (`pinned, videoFitMode, dpiPolicy, overrides, headerMode, resolutionLocked`) ana pencereye senkronlanır.

---

## 2. Kullanıcı iş akışları — ne yapabilir, ne yapamaz

Durum: ✅ çalışır (kod + test/günlük) · ⚠️ çalışır ama kusurlu · ❌ çalışmaz / yanlış · ❔ koddan çıkarım, doğrulanmadı.

### A. Açma ve hazırlık
| Akış | Durum | Not |
|---|---|---|
| Hub / başlıktan PiP aç | ✅ | Pencere DeX penceresinin CSS boyutunda, ekran ortasında açılır (`width: win.w, height: win.h, center: true`); "hep üstte" ana pencerenin durumuyla (`&pin=1`). |
| Ana pencerede ne görünür | ⚠️ | DeX penceresi yerine yalnız "Pencere ayrı ekranda açık" + "Masaüstüne geri al" düğmesi kalır (`WindowFrame.jsx:763-790`). Başlık/Hub/Kapat yok — çözüm tek: PiP'e dönmek. Tasarım kararı olabilir; not düşüldü. |
| Açılış hızı | ✅ ❔ | PiP, `BootSplash` ile backend sağlığını bekler, sonra `/api/windows` + `/api/apps` çeker; günlükte video/giriş soketi 20:21:42'de yeniden bağlandı (tek tüketici: ana pencerenin soketi önce kapanıyor — iyi). |
| İlk akış boyutu | ❌ | **Bulgu 2.** |

### B. Kullanım
| Akış | Durum | Not |
|---|---|---|
| Dokunma / fare / kaydırma / yapıştırma / hover | ✅ | Aynı `VideoCanvas`; PiP'te ölçüm `ownerDocument.defaultView` ile alınıyor. |
| Klavye (metin yazma, Enter, ok tuşları…) | ✅ | `injectDomKeyEvent`. |
| **Pencere yöneticisi kısayolları** | ❌ | **Bulgu 3.** Ctrl+G (tuş düzenini aç/kapat) dahil. |
| Tuş düzeni / oyun kipi | ⚠️ ❔ | Düzenler `localStorage`'tan okunur; PiP açıkken ana pencerede yapılan düzen değişikliği PiP'e canlı gitmez. Ctrl+G ölü olduğundan oyun kipinden "normal dokunmaya" klavyeyle çıkılamaz. |
| Video/ses/durum göstergeleri (HUD, kaplamalar) | ✅ | Aynı kaplamalar (donmuş, uygulama kilidi, kapandı…). |

### C. Pencere işlemleri (işletim sistemi tarafı)
| Akış | Durum | Not |
|---|---|---|
| Başlıktan sürükle (Windows kenara yapıştırma dahil), çift tık = büyüt/eski boyut | ✅ | `usePipOsWindow` işletim sistemine bırakır; testli. |
| 8 kenardan boyutlandırma; akış boyutu **fare bırakılınca** istenir | ✅ | `primary_button_down` (Rust `pointer.rs`); eski kabukta güvenli geri dönüş. |
| Küçült / büyüt / tam ekran / hep üstte | ✅ | Capabilities'te izinler var (`default.json`). Tam ekranda başlık hızlı-üst-kenar hareketiyle iner. |
| Başlık kipi (hover) DeX ile aynı karar | ✅ | `headerOverlay` → görüntü kutunun tamamını kullanır. |
| Başka monitöre taşıma (farklı DPR) | ✅ ❔ | `resize` olayı → bırakınca yeniden istek; DPR istek anında okunuyor. |
| Esc ile tam ekrandan çıkış | ⚠️ ❔ | DeX'te `handleWindowManagerShortcut` yapıyor; PiP'te bu katman yok → Esc telefona gider. Çıkış başlık düğmesiyle (tam ekranda üst kenara hızlı hareket). |

### D. Hub
| Akış | Durum | Not |
|---|---|---|
| Görüntü ölçeği, DP kipi, ekran kilidi, başlık kipi, **ön-iniş (yeni)** | ✅ | Aynı `useWindowHub`; değişiklik ana pencereye `state` komutuyla gider (ön-iniş seçimi `overrides` içinde → aktarma isteği ana pencerenin store'undan okunduğu için PiP'te seçilen değer de geçerli). |
| "Sayfayı yenile" | ❌ (bilinçli) | `ReloadPageButton enabled={hasAppSession && !isPip}` — PiP'te yok. DeX'te var; tutarsızlık notu. |
| Hata / bilgi bildirimi (toast) | ❌ | PiP'te toast bileşeni yok; PiP'in kendi store'unda üretilen bildirimler kimseye görünmez. Ana pencereye giden komutların bildirimleri ana pencerede çıkar (ama kullanıcı o an PiP'e bakıyor). |

### E. Pencereyi başka yere götürme
| Akış | Komut yolu | Sonuç |
|---|---|---|
| **Telefona aktar** | PiP → `handoff` olayı → ana pencere `handoffWindowToPhone` → PiP kapanır | Aktarım **backend'de başarıyla bitti** (günlük: `HANDOFF BAŞARILI`, ön-iniş açıkken `ÖN-İNİŞ` çalıştı) — **ama PiP'in kapanması backend'i kapattı (Bulgu 1)**: "Geri al" paneli hiç gelmedi. |
| Workspace'e gönder | `send-to-workspace` | Aynı: PiP kapanınca backend ölür ❌ |
| Masaüstüne geri al | `state` + PiP kapanır; ana pencere eski boyuta döner | Aynı ❌ |
| Kapat (✕) | `close` | Aynı ❌ |
| Alt+F4 / görev çubuğundan kapat | `tauri://destroyed` → ana pencere "masaüstüne dönüş" yeniden boyutlaması | Aynı ❌ |

**Sonuç:** Bu tablodaki yeşil görünen her şey, **kapanış yoluna girilene kadar** çalışıyor; kapanış yolu paketli sürümde backend'i öldürüyor.

---

## 3. Bulgu 1 (P0) — PiP kapanınca backend kapanıyor

### 3.1 Kanıt (günlük, 2026-11-11)
```
20:22:20.869  [Window:HANDOFF 📱] win=35f2cd806d7f telefona aktarılıyor          ← PiP "Telefona aktar" dedi
20:22:20.881  🛑 [Lifecycle] kapanış istendi (api)                                 ← +12 ms: kabuk POST /api/system/shutdown gönderdi
20:22:22.428  ✨ [HANDOFF BAŞARILI] com.google.android.youtube Display 0'a aktarıldı   ← aktarım yine de bitti
20:22:23.057  OpenDeX backend shutting down...  → pencereler kapatıldı → 20:22:23.651 shutdown complete
```
12 ms: `runFromPipWebview` komutu yolladıktan hemen sonra PiP'i kapatıyor; kapanışla aynı anda kabuk backend'e kapanış isteği yolladı. Kullanıcı sonra uygulamayı yeniden başlattı (20:23:27'de yeni oturum).

### 3.2 Neden
`frontend/src-tauri/src/main.rs`:
```rust
.on_window_event(|window, event| {
    if let tauri::WindowEvent::Destroyed = event {
        sidecar::shutdown_backend(window.app_handle());   // ← HER pencere için
    }
})
```
`Destroyed` her Tauri penceresinde tetiklenir — ana pencere, `os-window-*` (PiP), `ws-pip-*` (Workspace PiP). `shutdown_backend` (`sidecar.rs`) `SHUTTING_DOWN` bayrağını kurar, `POST /api/system/shutdown` yollar ve backend'i sonlandırır. Bayrak bir kez kurulunca geri alınmaz ve backend yeniden başlatılmaz → uygulama açık kalır, **arkasındaki backend ölüdür**.

Başlık: "tek pencere" varsayımı (`main.rs` üst yorumu: *"ONE native window only"*) 2026-10-15'te PiP ayrı pencere olunca bozuldu; kanca ilk commit'ten beri aynı.

### 3.3 Neden daha önce görülmedi
`shutdown_backend`, `BackendProcess` içinde bir çocuk süreç yoksa (`state.0 is None`: "dev modu ya da zaten çalışan backend") **hiçbir şey yapmaz**. `tauri dev` + elle başlatılmış backend ile PiP defalarca denendi ve hep çalıştı; **sidecar'lı paketli sürümde** (bugünkü taşınabilir paket) ilk kez PiP kullanıldı. Bu "yalnız paketlenmiş sürümde görünen hata" sınıfı (bkz. obfuscator dersi).

### 3.4 Etki zinciri
1. PiP kapanır → backend `close_all` çalıştırır: tüm pencereler kapanır, telefonda "uyanık kal", çoklu uygulama sesi gibi geçici ayarlar eski değerine döner (günlükte hepsi görülüyor).
2. Ana pencere backend'siz kalır → "Geri al" paneli (aktarım sonrası) gelmez, olay akışı kopar.
3. Kabuk yeniden başlatmayı bırakır (`SHUTTING_DOWN`) → kullanıcı uygulamayı kapatıp açmak zorunda.

### 3.5 Önerilen düzeltme (üç satır)
`Destroyed` yalnız ana pencere için: `if window.label() == "main"` (ana pencerenin etiketi `tauri.conf.json`'da yok → varsayılan `"main"`; `tray.rs` zaten `get_webview_window("main")` kullanıyor). Tray "Çıkış" ve `restart_app` zaten kendi yollarından çağırıyor, etkilenmez.

Ek güvence önerisi (tercihe bağlı): `RunEvent::ExitRequested` ile "son pencere kapanınca çık" ayrıca ele alınır; ana pencere gizliyken (tray) PiP açık kalırsa uygulama yaşamaya devam eder.

**Test:** Rust tarafında birim testi yok. En ucuz kapsama: `main.rs`'teki karar fonksiyonunu saf bir fonksiyona (`should_end_backend(label, event)`) çıkarıp `cargo test`; ya da cihazda elle: paketli sürümde PiP aç → "Masaüstüne geri al" → backend günlüğünde `kapanış istendi` **çıkmamalı**.

---

## 4. Bulgu 2 (P1) — PiP'te görüntü neden hafif kalite kaybediyor

### 4.1 Gözlenen
Aynı pencere, aynı yoğunluk (DPI **202** her iki yanda), ama akış boyutu DeX'ten PiP'e geçişte küçüldü (backend günlüğü, 20:21):
```
window opened ... (1080x1008)                     ← DeX penceresi
20:21:41  VideoWS DISCONNECT → 20:21:42 CONNECT   ← PiP devraldı
20:21:42.195  [Resize:REQ] -> 1080x952 (target_dpi=202)   ← PiP'in İLK isteği
```
Yükseklik **56 piksel** kısaldı. Genişlik aynı. Bundan sonra **tek bir istek bile yok** (sıradaki, 20:22:04'te kullanıcının elle boyutlandırması).

### 4.2 56 px nereden geliyor
`PipApp.jsx` ilk isteği şu girdilerle yapıyor: `windowW/H = window.innerWidth/innerHeight`, **`canvasW/H = 0`** (henüz ölçülmemiş), `isHeaderAutoHidden = false`. O durumda `targetDisplaySizeForMode` tahmine düşer (`windowMath.js:552-561`):

```js
canvasBoxForWindow(boxW, boxH, isHeaderAutoHidden)   // chromeH = 46 px (2 çerçeve + 44 px DeX başlığı)
```
Yani **DeX penceresinin 44 px'lik başlığı** PiP için varsayılıyor. 44 CSS px × DPR 1,25 = **55 fiziksel px** ≈ günlükteki 56. DeX penceresi başlığı gizli/hover kipindeydi (ilk akış 1008 = tüm yükseklik); PiP de aynı kipi izliyor (`headerOverlay` → görüntü kutunun tamamında). Yani PiP'in gerçek canvas kutusu **tahmin edilenden ~44 CSS px daha yüksek**.

### 4.3 Neden hiç düzelmiyor
`PipApp.jsx` boyut isteği `useEffect(..., [backendHealthy, winId, !!win, !!settings])` içinde; bağımlılıklarda **canvas ölçüsü yok**. Sıra:
1. `getSettings()` hızlı döner → `settings` dolu.
2. `/api/windows` + `/api/apps` döner → `win` store'a girer → **bu anda** efekt çalışır; `VideoCanvas` henüz mount olmadı/ölçmedi → `canvasW = 0` → tahmin.
3. `VideoCanvas`'ın `ResizeObserver`'ı ölçer (`setLocalGeometry({canvasW, canvasH})`) ama efekti **yeniden tetiklemez**.
4. Bir sonraki istek ancak kullanıcı pencereyi boyutlandırınca gelir — o zaman `current.canvasW` ölçülmüş olduğundan **doğru** hesaplanır.

Günlükte tek istek olması (ikinci bir istek yok) bu sıralamayla tutarlı. Mevcut test (`pipWindow.test.jsx:299`) ölçümü **önceden** yerleştirip sonra `resize` yolluyor — açılış anındaki yarışı kapsamıyor.

### 4.4 "Kalite kaybı" neden olarak görünür
- Akış (1080×952) kutudan (≈1080×1007) küçük; `object-fit: contain` ile dikeyde boşluk kalır ve konum **kesirli fiziksel piksele** düşer (≈27,75 px).
- DeX'te kalite şuna dayanıyor: `pixelExactBox` akış kutudan en çok **12 px** küçükse görüntüyü fiziksel piksel ızgarasına oturtur (`windowMath.js:399,412`) — kesirli konum ve ölçek yok. Fark 12 px'i aştığı için PiP'te **bu yol devre dışı**; tarayıcı doku konumu kesirliyken çift doğrusal yeniden örnekleme uyguluyor → yumuşak görüntü. Üstüne keskinleştirme filtresi (`feConvolveMatrix`) yumuşak bir kaynağı biraz halelendirir.
- Doğrulama hesabı (repo dışı, uygulamanın kendi fonksiyonlarıyla): doğru akış (1080×1008) kutuya verildiğinde `pixelExactBox` **1:1 kutu döndürüyor**; PiP'in aldığı (1080×952) ile **`null`** döndürüyor. (Betik: `…\scratchpad\pipsize.mjs`; iç değerler günlükteki sayılarla birebir değil çünkü PiP'in gerçek `innerWidth/innerHeight`'ı günlükte yok, ama mekanizma ve fark büyüklüğü aynı.)

### 4.5 Elenenler (kalite için bakıldı, neden değil)
| Aday | Sonuç |
|---|---|
| Yoğunluk (DPI) farkı | Hayır — 202 hem DeX'te hem PiP'te. |
| Keskinleştirme filtresi PiP'te yok | Hayır — `SharpenFilters` PiP belgesine basılıyor (testli). |
| WebView2 bellek düzeyi ("low") | Hayır — canlı akış varken hiç düşmüyor (`webviewMemory.js`). |
| Kodlayıcı bütçesi/odak | Hayır — `budget_reallocator` odağa göre yalnız **FPS** dağıtır, bit hızına dokunmaz. (Çözünürlük küçülünce `resolution_aware_bitrate` bit hızını doğal olarak biraz düşürür — ikincil.) |
| Çözücü farkı | Hayır — aynı `WindowVideoDecoder`/`VideoCanvas`. |

### 4.6 Önerilen düzeltme
1. İlk isteği **ölçüm gelene kadar bekletmek**: efekt `current.canvasW/H` > 0 olunca (ya da `VideoCanvas`'ın ilk ölçümünde) çalışsın; bağımlılıklara ölçülen kutu eklenir ve yinelemeyi önlemek için "bu boyut zaten istendi" koruması konur.
2. Ölçüm yokken kalan tahmin yolunda `isHeaderAutoHidden` PiP'te **`headerOverlay`** değerini taşısın; PiP'in başlığı 32 px, DeX'inki 44 px — `canvasBoxForWindow`'a PiP sabitleri verilmeli (ya da PiP hiç tahmin etmesin).
3. **Test:** `mountPip` içinde `canvasW=0` ile açılış → ardından `setLocalGeometry` → tam **bir** `commitResize` ve boyutu ölçülen kutuya göre; ayrıca "ölçüm gelmeden istek gitmez".

### 4.7 Kullanıcının hızlı doğrulaması (kod değiştirmeden)
1. PiP aç, görüntüye bak (yumuşak). 2. Pencereyi **1 piksel** boyutlandır (bırak). Görüntü netleşirse Bulgu 2 doğrulanmıştır (artık ölçülmüş kutuya göre istenir). 3. Kesin kanıt: PiP'te F12 → Elements → `canvas[data-window-id]`: **`data-pixel-exact` özniteliği yok** ve `canvas.width ≠ clientWidth × devicePixelRatio` ise kutuya oturmuyor; boyutlandırmadan sonra öznitelik görünür.

---

## 5. Bulgu 3 (P2) — Kısayollar PiP'te ölü tuş
`App.jsx` kısayol katmanı (`handleWindowManagerShortcut`) yalnız **ana pencerede** kurulu; `App` `?pip=` görünce erken `PipApp` döndürüyor. `VideoCanvas` ise tanıdığı WM kısayollarını telefona **iletmiyor** (`isWindowManagerShortcut`). Sonuç: Ctrl+W, Ctrl+M, Ctrl+Shift+F, Alt+Tab, Win+Ok, Ctrl+K (başlatıcı), **Ctrl+G** hiçbir yere gitmez.

En can sıkıcısı Ctrl+G: oyun kipinde fareyi/tuş düzenini bırakmanın belgelenmiş yolu. PiP'te oyun oynayan biri düzeni klavyeyle kapatamaz.
Öneri: PiP'e küçük bir kısayol katmanı — hangi eylemler PiP'te anlamlı: Ctrl+G (PiP'in kendi keymap store'u), Ctrl+W/Ctrl+M (komut olarak ana pencereye / işletim sistemi penceresine), Ctrl+Shift+F (`os.toggleFullscreen`), Esc (tam ekrandan çık); Alt+Tab/Win+Ok/Ctrl+K anlamsız → telefona **gitmemeleri** korunur ya da gitsin diye ayrılır.

## 6. Bulgu 4 (P3) — küçükler
- **Toast yok**: PiP'in kendi dünyasında bildirim sunucusu yok. İhtiyaç: PiP içinde üretilen hata/bilgi için küçük bir bildirim ya da ana pencereye iletim.
- **Sayfayı yenile** PiP'te kapalı (`!isPip`); tarayıcı uygulamaları için DeX'te var. Komut köprüsüne `reload-page` eklenerek açılabilir.
- **Ana pencerede PiP açıkken** yalnız "geri al" düğmesi var (Hub/Kapat yok).
- **Keymap senkronu**: PiP açılırken `localStorage`'tan yükleniyor; sonradan ana pencerede değişen düzen PiP'e canlı yansımıyor (❔ doğrulanmadı).
- **Test boşlukları**: açılış-anı boyut isteği (Bulgu 2); Rust tarafı (kapanış kancası) hiç test edilmiyor; `usePipHost` yarışı (komut + yıkım olayı sırası) yalnız mantık testiyle; günlükte sıra doğru çıktı (komut önce, kapanış 12 ms sonra).

---

## 7. Önerilen sıra ve efor

| Sıra | İş | Efor | Not |
|---|---|---|---|
| 1 | Bulgu 1: `Destroyed` yalnız `main` | ~3 satır Rust + `cargo check` | Yeni derleme gerekir (Tauri). **En yüksek değer.** |
| 2 | Bulgu 2: ilk isteği ölçüm gelince ver + PiP için doğru kutu sabitleri + test | küçük-orta (PipApp efekti + 1-2 test) | Paket derlemesi şart değil (frontend; yine de paketli sürümde göz ile bakılmalı). |
| 3 | Bulgu 3: PiP kısayol katmanı (Ctrl+G, Ctrl+Shift+F, Esc, Ctrl+W/M) | orta | Önce hangi kısayolların PiP'te anlamlı olduğuna karar gerekir. |
| 4 | Bulgu 4: toast, yenile, keymap senkronu | küçük her biri | İsteğe bağlı. |

## 8. Cihaz doğrulama planı (düzeltmeden sonra)
1. **Paketli** sürümde PiP aç → "Masaüstüne geri al" / ✕ / Alt+F4 → backend günlüğünde `kapanış istendi` olmamalı; ana pencere çalışmaya devam etmeli.
2. PiP'ten "Telefona aktar" → "Geri al" paneli çıkmalı; geri al → PiP olmadan masaüstüne dönmeli.
3. PiP aç, boyutlandırmadan görüntüyü kontrol et: net olmalı; `canvas[data-pixel-exact]` var; günlükte PiP'in ilk `Resize:REQ` boyutu DeX'inkiyle aynı yükseklik sınıfında.
4. Başlık kipi "hover" ve "sabit" ile iki kez tekrarla; farklı DPR'li ikinci monitöre taşı.

## 9. Bu raporun kanıt listesi
- `src-tauri/src/main.rs` (`on_window_event`), `sidecar.rs` (`shutdown_backend`, `SHUTTING_DOWN`), `tray.rs`, `restart.rs`, `capabilities/default.json`.
- `frontend/src/window/PipApp.jsx`, `pip/{pipBridge,usePipHost,usePipOsWindow,useFastEdgeReveal}.js`, `titlebar/{useOsWindowController,useWindowHub}.js`, `WindowFrame.jsx` (PiP yaşam döngüsü, 148-237 ve 760-790), `VideoCanvas.jsx`, `windowMath.js` (`canvasBoxForWindow`, `exactFitDisplaySize`, `pixelExactBox`, `targetDisplaySizeForMode`), `wmShortcuts.js`, `App.jsx`, `lib/webviewMemory.js`, `workspacePip/workspacePipHost.js`.
- Günlük: `OpenDeX_0.9.2_windows-x64_portable\OpenDeX\logs\opendex-20261111.log` (satır 463-610 civarı; PiP açılışı 20:21:41, ilk istek 20:21:42.195, aktarım 20:22:20.869, kapanış isteği 20:22:20.881).
- Repo dışı hesap: `scratchpad\pipsize.mjs` (uygulamanın `windowMath.js`'ini içe aktarır).
- Önceki iş notları: PiP çerçevesiz geçiş (2026-10-15), hover başlık + bırakınca boyutlandırma (2026-10-26).

---

## 10. Uygulananlar (2026-11-11, aynı gün — commit edilmedi)

- **Bulgu 1:** `main.rs` — `Destroyed` yalnız `main` etiketli pencerede backend'i kapatır (`ends_the_app`, birim testli). Tauri'nin yeniden derlenmesi gerekir.
- **Bulgu 2:** PiP, DeX penceresindeki görüntünün birebir boyutunda açılır (`pipInitialSize`); ilk bakış canvas ölçülünce yapılır ve akış zaten oturuyorsa telefona **hiçbir istek gitmez** (`streamFitsTarget`); ölçüm gelmezse PiP'in kendi çerçevesinden (2 px + 32 px) hesaplanır. Masaüstüne dönüşte pencerenin kendi başlık kipi esas alınır, akış değişmediyse istek yok.
- **Uzat / Kırp:** piksel ızgarasına oturma yalnız "Sığdır"da; Uzat/Kırp kutuyu doldurur.
- **Masaüstü kalıcılığı + simge önbelleği:** CHANGELOG [Unreleased] altında ayrıntılı.
- **Bulgu 3 + 4 (aynı gün, sonradan):** PiP kısayol katmanı (`pip/usePipShortcuts.js`: Ctrl+G, Ctrl+W, Ctrl+M, Ctrl+Shift+F, Ctrl+Alt+Aşağı, Esc), PiP içinde bildirim (`Toasts`), başlıkta "Sayfayı yenile". Keymap senkronu zaten vardı (`storage` olayı, `keymapStore.test.js` kapsıyor) — değişiklik gerekmedi.
