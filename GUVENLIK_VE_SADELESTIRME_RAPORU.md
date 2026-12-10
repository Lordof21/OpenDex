# OpenDeX — güvenlik, "tek yerden yönetim" ve sadeleştirme raporu

> **Tarih:** 2026-12-10 · **Durum:** yalnız rapor, koda dokunulmadı.
> **Yöntem:** kritik yolların kod okuması, kalıp taraması, tekrar eden blok ölçümü, ayar varsayılanlarının karşılaştırılması, yerel günlük
> dosyalarında sayım (içerik yazdırılmadan). **Canlı saldırı denemesi yapılmadı**; "Doğrulandı" = koddan doğrulandı.
> Kodun tamamı okunmadı; okunmayan yerler §7'de.

## 0. Özet

Temel güvenlik sağlam: iki bağımsız kilit (Origin/Host koruması ve anahtar), girdi doğrulama, telefon yardımcısıyla karşılıklı kimlik
doğrulama. **Acil, uzaktan sömürülebilir bir açık bulmadım.** En önemli eksik, masaüstü uygulamasının arka ucun kim olduğunu
doğrulamaması (G1).

| # | Bulgu | Önem | Efor |
|---|---|---|---|
| **G1** | Uygulama, 8710 portunda ne dinliyorsa ona güveniyor | **Orta** | S-M |
| **G2** | Çalan parçanın/videonun adı günlüğe yazılıyor | Düşük-Orta (gizlilik) | S |
| G3 | Bir sorgu parametresi doğrulanmadan daemon'a gidiyor | Düşük | S |
| G4 | Görev numarası iki farklı kurala göre temizleniyor | Düşük | S |
| G5 | `adb` yolu seçme ucu kabuk anahtarı istemiyor | Düşük | S |
| G6 | Telefona giden komutlarda tırnaklama tutarsız | Bilgi | S |
| G7 | Tauri izinleri gereğinden geniş | Düşük (sertleştirme) | S |
| **D1** | Servis açma/kapama beş ayrı listede | **Orta** (güvenilirlik) | M |
| **T1** | Arka ucun hata metinleri Türkçe sabit: yabancı dilde de Türkçe çıkıyor | **Orta** (ürün) | M |

Efor: **S** ≤ 1 gün · **M** 2-4 gün.

---

## 1. Güvenlik bulguları

### G1 — Uygulama arka ucun kim olduğunu doğrulamıyor (Orta)

**Ne:** Masaüstü uygulaması açılırken yalnız "8710 portuna bağlanılabiliyor mu" diye bakıyor
([sidecar.rs:35](frontend/src-tauri/src/sidecar.rs#L35)). Bağlanılıyorsa kendi arka ucunu başlatmıyor, arayüz de API anahtarını
[o adrese](frontend/src/lib/apiToken.js#L10) gönderiyor.

**Senaryo:**
- 8710'u başka bir program tutuyorsa (ör. bir geliştirme sunucusu) OpenDeX çalışmaz **ve** anahtarın o programa gider.
- Ortak bir bilgisayarda **başka bir Windows kullanıcısının** programı 8710'u önceden tutarsa anahtarını alır. Anahtar kalıcı olduğu
  için gerçek arka uç sonradan açıldığında telefonunu yönetebilir ve izin verilen PC klasörlerini okuyabilir.

**Neden önemli:** [SECURITY_MODEL.md](docs/SECURITY_MODEL.md) "başka bir kullanıcıya karşı korunuyoruz" diyor. Telefon yardımcısı için
bu sorun zaten çözülmüş (karşılıklı HMAC), arayüz ↔ arka uç için çözülmemiş. Tek kullanıcılı bilgisayarda risk çok küçük: aynı
kullanıcının programı anahtarı dosyadan da okuyabilir.

**Çözüm:** uygulama rastgele bir sayı yollasın; arka uç `HMAC(anahtar, sayı)` ile cevap versin; doğrulanmadan anahtar gönderilmesin.
Daemon'daki yöntemin aynısı.

### G2 — Medya başlıkları günlüğe yazılıyor (Düşük-Orta)

**Ne:** [media_control.py:172](backend/app/device/media_control.py#L172) çalan içeriğin `title` ve `artist` alanlarını INFO düzeyinde
yazıyor. Bu bilgisayardaki günlüklerde 34 satır `title=` var.

**Senaryo:** "Logları kopyala" ya da GitHub'a günlük ekleme sırasında hangi videoyu izlediğin de gider. Güvenlik belgesi bildirim
metninin yazılmadığını söylüyor, medya için bir şey demiyor; kullanıcı bunu beklemez.

**Çözüm:** başlık yerine uzunluğunu yazmak (bildirimlerde yapıldığı gibi).

> Kontrol edildi: günlüklerde API anahtarı **yok** (0 eşleşme), Wi-Fi parolaları maskeleniyor, sayfa adresleri yalnız alan adı
> olarak yazılıyor.

### G3 — `/api/media/status?package=` doğrulanmıyor (Düşük)

Diğer bütün paket alanları `PackageName` ile doğrulanıyor; [bu sorgu parametresi](backend/app/api/v1/endpoints/notifications.py#L288)
düz `str`. `fresh=true` ile [daemon komut satırına](backend/app/device/device_daemon_client.py#L693) olduğu gibi giriyor.
Satır sonu engellendiği için **ikinci komut çalıştırılamaz**, yalnız aynı satıra fazladan sözcük eklenebilir; anahtar da gerekir.
**Çözüm:** parametreyi `PackageName` yapmak (tek satır).

### G4 — Görev numarası iki farklı kurala göre temizleniyor (Düşük)

[Bir yerde](backend/app/device/device_daemon_client.py#L903) `"7;exec"` reddediliyor ve yorum "7'ye indirilmemeli, yanlış görev
taşınır" diyor. [Diğer metotlar](backend/app/device/device_daemon_client.py#L910) rakam dışını silip 7 yapıyor (dosyada 9 yer).
Komut enjeksiyonu değil, **yanlış görevi etkileme** riski. **Çözüm:** tek bir `_ids()` yardımcısı, reddeden kural.

### G5 — `adb` yolu seçmek kabuk anahtarı istemiyor (Düşük)

Dosya yöneticisinde erişimi genişletmek, API anahtarına ek olarak kabuk anahtarı istiyor. [`/adb/locate`](backend/app/api/v1/endpoints/adb_setup.py#L49)
ise yalnız API anahtarıyla, adı `adb`/`adb.exe` olan **herhangi bir dosyayı çalıştırıp** kalıcı seçim yapıyor. Anahtarı olan zaten
yerel bir program olduğu için yeni bir yetki vermiyor, ama iki kural birbirini tutmuyor.
**Çözüm:** bu uca da `X-OpenDex-Shell` istemek.

### G6 — Komut tırnaklama tutarsız (Bilgi)

`adb shell` satırlarında bazı yerler `shlex.quote` kullanıyor, çoğu kullanmıyor
(ör. [window_lifecycle_coordinator.py:136](backend/app/windows/window_lifecycle_coordinator.py#L136) `am force-stop {pkg}`).
Baktığım kaynaklar doğrulanmış API girdisi ya da telefonun kendisi, yani **açık değil**. Ama koruma tek bir yerde değil; yeni bir uç
doğrulamayı unutursa arkasında ikinci kilit yok. **Çözüm:** `adb.shell_argv("am", "force-stop", pkg)` gibi, her parçayı kendisi
tırnaklayan bir yardımcı (`run_java_tool` bunu zaten yapıyor).

### G7 — Tauri izinleri (Düşük, sertleştirme)

- `withGlobalTauri: true` ([tauri.conf.json:13](frontend/src-tauri/tauri.conf.json#L13)): kodda `window.__TAURI__` yalnız "Tauri'de
  miyim" diye bakmak için kullanılıyor; kapatılabilir görünüyor (denenmeli).
- İzin dosyasında `"windows": ["*"]`: PiP pencereleri de ana pencerenin bütün izinlerine sahip.
- Webview, `fs_shell_token` komutuyla kabuk anahtarını okuyabiliyor. Yani arayüzde bir XSS olursa iki kilit birden düşer. Şu an XSS
  yolu bulmadım (§6), ama bu yüzden "ham HTML yok" kuralı korunmalı.

---

## 2. Güvenilirlik ve doğruluk

### D1 — Servis yaşam döngüsü beş ayrı listede (Orta)

[main.py](backend/app/main.py) içinde başlatma, durdurma, başarısız bağlanma, bağlantı kesme ve kapanış ayrı ayrı yazılmış:
- Durdurma listesi her adımı ayrı korumaya alıyor ("biri patlarsa diğerleri dursun").
  [Bağlantı kesme](backend/app/main.py#L1028) adımların çoğunu korumasız sırayla çağırıyor.
- [Kapanışta](backend/app/main.py#L1137) `daemon_client.stop` yok. Bilerek olabilir, doğrulanmalı.

**Çözüm:** her servis `on_bind` / `on_unbind` ile bir kez kaydolur; sıra ve hata yalıtımı tek yerde olur.

### D2 — Tanı ucu hata olsa da "tamam" diyor

[`/api/diagnostics/test/audio`](backend/app/api/v1/endpoints/diagnostics.py#L98) hata yakalayınca `status: "ok"` ve "ses hattı aktif"
döndürüyor. Üç `/test/*` ucunu arayüz **hiç çağırmıyor**. **Çözüm:** silmek; kalacaksa hatayı hata olarak döndürmek.

### D3 — Kopyalar ayrışmış

- Sekme gizlenince parmağı ekrandan kaldıran koruma yalnız `VideoCanvas`'ta var; `WorkspaceCanvas` ve Workspace PiP'te yok.
- [useWindowHub](frontend/src/window/titlebar/useWindowHub.js#L54) ortak Esc sırasını (`lib/escapeStack.js`) kullanmıyor; sırada
  başka katman varken Esc, Hub yerine onu kapatır.

---

## 3. Tek yerden yönetilmeyenler

### T1 — Hata metinleri çevrilmiyor (Orta, kullanıcı görür)

Arka uçta Türkçe yazılmış **58** `detail=` metni var. Arayüz [`detail`'i olduğu gibi gösteriyor](frontend/src/lib/api.js#L24).
İngilizce ya da Almanca kullanan biri de "Cihaz bağlı değil." görür. 20 dil desteği burada deliniyor.
**Çözüm:** arka uç `code` döndürsün (`no_device`), arayüz `t()` ile çevirsin. Dosya yöneticisi (`FsError`) bunu zaten böyle yapıyor.

### T2 — Yerleşik uygulama listesi birkaç yerde

Aynı dört uygulama [appRegistry.js](frontend/src/desktop/appRegistry.js#L8) (iki liste ve iki ayrı eşleme) ile
[Desktop.jsx](frontend/src/desktop/Desktop.jsx#L116) içinde yeniden yazılı; başlatıcı ve simge ayrıca. Güncellemeler uygulamasını
eklemek için 4 dosyada yaklaşık 9 yer değişti. **Çözüm:** tek bir `builtinApps.js` (kimlik, ad, simge, pencere açıcı).

### T3 — Aynı "Tauri'de miyim" kontrolü 11 dosyada

**Çözüm:** `lib/isTauri.js`.

### T4 — DPI sınırları üç farklı

| Yer | Aralık |
|---|---|
| [windowMath.js](frontend/src/window/windowMath.js#L18) | 120 – 480 |
| [DexSettings.jsx](frontend/src/taskbar/DexSettings.jsx#L113) | 130 – 340 |
| Arka uç `custom_dpi` | 0 – 1200 |

Farklılık bilinçli olabilir, ama bir yerde yazılı değil. **Çözüm:** sınırları tek dosyada adlandırmak.

### T5 — Ayar varsayılanları arayüzde ikinci kez yazılı

[useSettingsController](frontend/src/settings/useSettingsController.js#L48) her ayarın varsayılanını tekrar ediyor. Bir sapma buldum:
görüntü sığdırma arayüzde `fill`, [arka uçta](backend/app/schemas/settings.py#L16) `contain`. Yalnız ayarlar yüklenene kadar görünür.
**Çözüm:** varsayılanlar arka uçtan gelsin; arayüz yüklenene kadar bekleme durumu göstersin.

### T6 — Port 8710 elle yazılı

`apiToken.js`, CSP, `sidecar.rs` (3 yer), `vite.config.js`. `OPENDEX_HTTP_PORT` değiştirilirse masaüstü uygulaması çalışmaz
(ayar açıklaması bunu söylüyor). G1 çözülürken tek sabite bağlanabilir.

---

## 4. Kod tekrarı (azaltma)

Birebir kopya az: frontend'de ~260, arka uçta ~60 satır. Asıl fırsat aynı işi yapan farklı kod.

| İş | Tahmini net satır |
|---|---|
| `useDismiss` ("dışarı tıklayınca kapat", en az 9 yer) ve menüde ok tuşları | 100-150 |
| Dokunma ve yapıştırma hook'ları (3 bileşen) | ~120 |
| Mağaza yardımcıları `patchWindow` / `patchTask` (`windows.map` 51 yer) | 80-120 |
| "Ayarı değiştir, geri ver" temel sınıfı ([phone_awake](backend/app/device/phone_awake.py), [freeform_caption](backend/app/device/freeform_caption.py), [multi_audio_focus](backend/app/device/multi_audio_focus.py)) ve 4 kopya birleştirme döngüsü | 90-130 |
| Endpoint ortak hata yakalayıcıları ve `RequireDevice` (11 elle kontrol) | 80-120 |
| `localStorage`, pano, `clamp`, ön yüz penceresi kurucusu | ~100 |
| Servis kayıt sistemi (D1) ve görev yardımcıları (G4) | ~130 |
| **Toplam** | **700-900** |

Toplam kod ~102.000 satır; azalma %1'in altında. Asıl kazanç tutarlılık.

## 5. Ölü ya da eskimiş

| Ne | Satır | Not |
|---|---|---|
| [app_continuity.py](backend/app/windows/app_continuity.py): hiçbir dosya içe aktarmıyor | 673 | Daha önce bilerek tutuldu; silme kararı senin |
| `/api/diagnostics/test/*` uçları: arayüz kullanmıyor | ~150 | Bkz. D2 |
| [`fingerprint_of`](backend/app/device/network_assessment.py#L230): "bu ağı bir daha sorma" kaldırıldı, hesap duruyor | ~20 | Modül açıklaması da eski |
| [SECURITY_MODEL.md:9](docs/SECURITY_MODEL.md#L9) "dışarı hiçbir bağlantı kurmaz" | — | **Yanlış:** sürüm denetimi GitHub'a bağlanıyor; aynı belgenin başka yeri bunu söylüyor |

---

## 6. Kontrol edilip iyi bulunanlar

- Origin + Host koruması, WebSocket dahil (DNS rebinding düşünülmüş).
- Anahtar sabit süreli karşılaştırılıyor; loopback dışına açılmak için açık izin ve elle verilmiş anahtar şart.
- İstek gövdesi ve WebSocket mesajı sınırlı; güvenlik başlıkları her yanıtta.
- Paket adı, makine adı, medya eylemi, Bluetooth adresi sınırda doğrulanıyor; daemon satırında satır sonu son kapıda engelleniyor.
- Java araçlarına giden her argüman tırnaklanıyor; Wi-Fi SSID/parola tırnaklı ve günlükte maskeli.
- adb indirme: yalnız `dl.google.com`, SHA-1 kontrolü, zip dışına yazma engeli, boyut sınırı.
- Dosya önizleme sandbox CSP ile; DOCX `sandbox=""` iframe'de; sürüm notları HTML üretmiyor, yalnız `https` bağlantı.
- Sahipsiz bırakılan arka plan görevi (`create_task`) bulmadım.

## 7. İncelenmeyenler

Java telefon yardımcısı ve `DaemonAuth`, dosya yöneticisinin yol politikası (`fs/`), Rust tarafının `sidecar.rs` ve izinler dışı,
bağımlılık güvenlik taraması (`npm audit` / `pip-audit` çalıştırılmadı), `adb forward` ile açılan scrcpy portları, canlı sızma denemesi.

---

## 8. Önerilen sıra

| Adım | İçerik | Efor |
|---|---|---|
| **1. Hızlı düzeltmeler** | G2, G3, G4, D2, SECURITY_MODEL cümlesi, `fingerprint_of` | ~1 gün |
| **2. Arka uç kimliği** | G1 (+ T6), G5, G7 | 2-3 gün |
| **3. Servis yaşam döngüsü** | D1 | 2-3 gün |
| **4. Hata kodları** | T1 (flyout'tan önce: yeni kod da aynı kuralı kullansın) | 2-4 gün |
| **5. Ortak hook'lar** | `useDismiss`, dokunma, mağaza yardımcıları, T2, T3 (D3 de kapanır) | 3-4 gün |

Her adımdan sonra pytest ve vitest. G1 ve G7 paketlenmiş uygulamada elle denenmeli.
