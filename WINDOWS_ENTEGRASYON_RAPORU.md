# OpenDeX × Windows — Bütünleşik Deneyim Raporu

> **Durum:** rapor — **kod yazılmadı** · 2026-12-04 · Okuyucu: proje sahibi (karar verecek kişi) ve işi yapacak mühendis.
> **İşaretler:** ✅ kodda ya da kaynakta doğrulandı · ⚠️ bu oturumda doğrulanamadı, önce küçük bir deneme (spike) gerekir · 💡 benim önerim.
> **Kaba efor ölçeği** (tek geliştirici, cihaz testi dahil; ±%50): **S** ≤ 2 gün · **M** 3-6 gün · **L** 1-2 hafta · **XL** 2-4 hafta.

## Revizyon 3 — yaratıcı öneriler ayıklandı (2026-12-05)

- **Zaten var → çıkarıldı:** Y7 (güvenlik rozeti + "telefonda ne değiştirdim") ve Y10 (oyun kapısı — tuş düzeni zaten var; PiP Hub ve tuş düzeninde görülür).
- **Reddedildi → çıkarıldı:** Y11 (kamera + OCR), Y12 (masa başı profili), Y13 (demo modu), Y14 (imzalama + winget + sürüm hattı).
- Onlara bağlı her şey de kaldırıldı: kamera bölümü (eski §1.5) ve B13, §10'daki imzalama/winget maddeleri, K12, R13, ilgili kaynaklar.
- **Y6 (kilit/uyku/sunum duyarlılığı) onaylandı.**
- **Y1-Y5, Y8, Y9:** karar sonra.
- Hızlı panelin güncel tasarımı ayrı belgede: `FLYOUT_TASARIMI.md` (§5.5'in yerini aldı).

## Revizyon 2 — kullanıcı kararları (2026-12-04, aynı gün)

1. **PiP altyapısı sıfırdan yazılmayacak.** "Pencere modu" = bugünkü PiP penceresinin varsayılan sunum hâline gelmesi + yeni kabuk parçaları (tepsi, flyout, pencere kimliği). Yeniden yazılan şey yok; PiP'e eklenenler: telefon uygulamasının simgesi/adı, kendi görev çubuğu grubu, sabitlenebilirlik (§5.8, §7.5).
2. **Windows'un Wi-Fi/ses panelinin içine girmiyoruz; kendi flyout'umuzla gidiyoruz** (§5.5 yeniden tasarlandı: "sakin panel").
3. **Görev çubuğunda her pencere kendi uygulama simgesiyle durmalı ve sabitlenebilmeli;** sabitli uygulamaya basınca telefon bağlı değilse "Telefona bağlan" ekranı gelir, bağlanınca bekleyen uygulamalar açılır; en çok 2-3 (§5.11).
4. **Flyout'ta "DeX moduna geç" düğmesi** doğrudan geçiş yapar (§5.5).
5. **DeX modunda çarpı davranışı** soru olarak açık; önerim §5.12'de, karar K15.

## İçindekiler

0. [Özet](#0-özet)
1. [Önceki önerilerle ilgili cevaplar](#1-önceki-önerilerle-ilgili-cevaplar) (1, 5, 8, 9 numaralılar)
2. [Vizyon ve ilkeler](#2-vizyon-ve-ilkeler)
3. [Terimler sözlüğü — internette aramak için](#3-terimler-sözlüğü--internette-aramak-için)
4. [Bugünün durumu: koddan bulgular](#4-bugünün-durumu-koddan-bulgular)
5. [Ürün tasarımı](#5-ürün-tasarımı)
6. [Yaratıcı öneriler (senin dediklerinin ötesinde)](#6-yaratıcı-öneriler-senin-dediklerinin-ötesinde)
7. [Teknik mimari ve fizibilite](#7-teknik-mimari-ve-fizibilite)
8. [Yol haritası](#8-yol-haritası)
9. [Onaylanan özelliklerin yerleşimi](#9-onaylanan-özelliklerin-yerleşimi)
10. [Konumlandırma](#10-konumlandırma)
11. [Başarı ölçütleri (telemetri olmadan)](#11-başarı-ölçütleri-telemetri-olmadan)
12. [Riskler](#12-riskler)
13. [Yapmayacaklarımız](#13-yapmayacaklarımız)
14. [Senin vereceğin kararlar](#14-senin-vereceğin-kararlar)
15. [Sonraki adım](#15-sonraki-adım)
16. [Kaynaklar](#16-kaynaklar)

---

## 0. Özet

**Tek cümle:** OpenDeX'i "Windows'tan ayrı duran bir masaüstü uygulaması" olmaktan çıkarıp **Windows'un içinde yaşayan bir telefon katmanına** çevirelim; bugünkü tam DeX masaüstü ise isteyenin açtığı bir **mod** olarak kalsın.

| | **Pencere modu** (çalışma adı) | **Masaüstü modu** (çalışma adı) |
|---|---|---|
| Fikir | Telefon uygulamaları Windows'ta **kendi penceresinde** açılır; OpenDeX arka planda, tepsidedir | Bugünkü tam DeX deneyimi: masaüstü, alt bar, paneller |
| Başlatma | Başlat menüsü / arama, tepsi paneli, görev çubuğu, kısayol | OpenDeX'i açıp "Masaüstü modunu aç" |
| Bildirimler | **Windows'un kendi bildirim merkezinde** (OpenDeX çatısı altında) | DeX bildirim merkezi (+ isteğe bağlı Windows bildirimi) |
| Hızlı kontroller | **Tepsi ikonundan açılan hızlı panel** | DeX hızlı panelleri |
| Görev çubuğu | **Windows'unki** (her telefon uygulaması kendi simgesiyle) | OpenDeX alt barı |

İkisi **aynı oturumun iki sunumudur** (bkz. §5.2): telefon bağlantısı, pencereler, ses yolları aynı kalır; yalnızca pencerelerin *nerede* durduğu değişir.

### En önemli 8 sonuç

1. **Fikir uygulanabilir ve altyapı büyük ölçüde hazır.** ✅ Telefon uygulaması penceresini Windows'ta gerçek bir OS penceresi olarak açan PiP mekanizması zaten var (`/?pip=`, çerçevesiz, kendi başlığı, yalnızca sabitlenince "hep üstte"). "Pencere modu" büyük ölçüde bunu *varsayılan sunum* yapmaktır.
2. **Windows 11'in kendi "Hızlı Ayarlar" paneline (Wi-Fi/ses/pil) kutucuk eklenemez.** ⚠️ Üçüncü tarafa açık bir API bulamadım. Doğru yol: **tepsi ikonu + kendi hızlı panelimiz** — Chrome OS'in *Phone Hub*'ı bunun kanıtlanmış örneği. Windows Widgets paneli ise paketli (MSIX) uygulama ve Adaptive Card ister; MSI/taşınabilir dağıtımımıza uymaz.
3. **İndirmelerin ~%79'u taşınabilir zip** ✅ (v0.9.3: portable **46**, MSI **12** — GitHub sayacı, 04.12.2026; senin kendi indirmelerin de içinde olabilir). Bu yüzden her Windows özelliği **kurulumsuz sürümde de** çalışmalı; MSI'a özel hiçbir şeye dayanma. MSI'da bildirim kimliği hazır ✅, taşınabilirde yok → ilk açılışta "Windows'a kaydet" adımı gerekir.
4. **En büyük teknik risk: gizli ana pencere.** ⚠️ Pencere modunda ana pencere (store, olay akışı, ses oynatıcı burada yaşıyor) gizlenecek. Tauri'nin `background_throttling` seçeneği **Windows'ta desteklenmiyor** ✅; tarayıcılar gizli/küçültülmüş görünümü ~5 dk sonra kısabilir/askıya alabilir. Önce 1 günlük bir deneme şart (§7.2).
5. **Tepsi ikonu kodda atanmamış.** ✅ `tray.rs` `.icon(...)` çağırmıyor, `tauri.conf.json`'da `trayIcon` yok → ikon boş/görünmez olabilir ⚠️. Çalışan uygulamada gözle kontrol et; tüm planın dayanağı tepsi.
6. **Bildirimler 3 aşamada gelmeli:** (a) basit toast + tıklayınca uygulamayı aç, (b) düğmeler, (c) satır içi yanıt. Windows'ta (c) için COM etkinleştirici gerekebilir ⚠️.
7. **Yaratıcı öneriler (§6):** Başlat/görev çubuğunda *gerçek uygulama* hissi (rozet, ilerleme, Jump List), **doğrulama kodu yakalayıcı** (ama Android 15+ OTP bildirimlerini gizliyor ✅ → önce deneme), "sihirli aktarım" (telefonda çekilen ekran görüntüsü PC panosunda), **Devam et** (telefonda açık uygulamayı tek tıkla PC'ye), bağlantı güvenliği rozeti ve "telefonda ne değiştirdim" şeffaflık sayfası, bildirim devri.
8. **Yol haritası 5 faz + paralel küçük işler** (§8). İlk adım **Faz 0: 7 küçük deneme** (§8) — hiçbirini ürüne katmadan riskleri ölçer.

> **Senden gereken:** §14'teki 13 karar (hepsinin önerisi yazılı). En önemlisi K1 (mod adları) ve K10 (Rust bağımlılıkları). §3'teki terimlere bak, **aklındakini yaz**; adlandırmayı ona göre kilitlerim.

---

## 1. Önceki önerilerle ilgili cevaplar

Onayladıkların: **2, 3, 4, 6, 7** (bkz. §9 — hangi fazda). Aşağıda açıklama istediklerin: **1, 5, 8, 10**; yeniden tanımladığın: **9**.

### 1.1 Öneri 1 — "Her zaman hazır" paketi: ne olacak?

Bugün OpenDeX'i her seferinde elle açıyorsun; kapatınca uygulama ve arka uç tamamen kapanıyor; OpenDeX açık değilken telefondan gelen hiçbir şeyi görmüyorsun. Önerilen paket 5 parçadır:

| Parça | Ne yapar | Kullanıcı ne görür |
|---|---|---|
| **Windows ile başla** | Bilgisayar açılınca OpenDeX sessizce başlar (pencere açmaz) | Hiçbir şey; tepsiye bir ikon gelir |
| **Tepsiye küçül** | Pencereyi X ile kapatınca uygulama **kapanmaz**, tepsiye iner. Gerçek çıkış: tepsi menüsünde "Çıkış" | İkon kalır; arka uç çalışmaya devam eder |
| **Bilinen telefonu otomatik bağla** | Telefon takılınca / aynı Wi-Fi'de görününce bağlanır | Tepsi ikonu renklenir, ipucu: "POCO X7 Pro · %74 · USB" |
| **Windows bildirimleri** | Telefon bildirimleri Windows'un sağ altında çıkar | WhatsApp — Ayşe: "Akşam gelir misin?" [Aç] |
| **Tek tıkla geri gel** | Bildirime / tepsi ikonuna tıklayınca ilgili uygulama penceresi açılır | WhatsApp penceresi belirir |

**Bir gün nasıl geçer (bugün ↔ yarın):**

| Saat | Bugün | Yarın |
|---|---|---|
| 08:30 | Bilgisayarı açarsın, OpenDeX'i bulup açarsın, "Cihaz bağla" penceresi | Bilgisayar açılır; tepsiye gri bir telefon ikonu gelir ("Telefon yok") |
| 08:31 | Telefonu takarsın, bağlan'a basarsın | Telefonu takarsın; ikon renklenir, ipucu "POCO X7 Pro · %54 · USB" |
| 10:15 (ders) | OpenDeX kapalı; WhatsApp'ı telefonda kaçırırsın | Sağ altta: **Hoca — Ödev perşembe** [Aç]; tıklarsın, WhatsApp penceresi açılır |
| 13:00 | — | SMS: banka kodu → bildirim: "Doğrulama kodu 482 913" [Kopyala] (bkz. §6 Y2: Android 15+ engeli) |
| 17:00 (evde Wi-Fi) | Her seferinde "Cihaz bağla" | Kayıtlı telefon görünür: şifreli kablosuz ise sessizce bağlanır; **5555 ise** bildirim: "Telefon bulundu (5555 — şifresiz). Bağlan?" → güvenlik paneli çıkar |
| 23:00 | Pencereyi kapatırsın, her şey kapanır | Pencereyi kapatırsın; tepsi ikonu kalır. "Çıkış" ile tamamen kapanır |

**Güvenlikle çakışma ve çözümü (önemli):** "5555 bağlandığında panel **her seferinde** gösterilmeli" kuralın var. Sessiz otomatik bağlanma bununla çelişir. Çözüm: ayar **"Otomatik bağlan: Kapalı / Yalnızca USB / USB + şifreli kablosuz (önerilen)"**; düz 5555 hattı **asla sessiz bağlanmaz**, yalnızca bildirimle sorar ve güvenlik paneli yine çıkar.

**Bağımlılıklar:** tek örnek, otomatik başlat, tepsi menüsü, bildirim köprüsü için Rust tarafında yeni eklentiler (K10). Bildirim kısmı Faz 2'dir; tepsi/otomatik başlat/tepsiye küçül Faz 1'dir.

### 1.2 Öneri 5 — "Android 16 uyumluluk testi + DeX for PC'den gelenler belgesi" (sade anlatım)

İki ayrı iş var, ikisi de küçük:

**(a) Uyumluluk testi — "Android'in kendi masaüstü modu ile OpenDeX birbirini bozuyor mu?"**
Android 16'nın (QPR3, Mart 2026) kendi masaüstü modu artık genel kullanımda: Pixel ve Samsung telefonlar harici monitöre bağlanınca görev çubuklu, pencereli bir masaüstü açıyor ✅ ([Android Developers](https://developer.android.com/blog/posts/android-devices-extend-seamlessly-to-connected-displays)). OpenDeX ise telefonda **sanal ekranlar** açıyor ve bazı geliştirici ayarlarını açıyor (ör. serbest pencere, `force_desktop_mode_on_external_displays` — bkz. `docs/SECURITY_MODEL.md`). Akla gelen sorular:

1. OpenDeX'in sanal ekranını Android "harici ekran" sanıp kendi görev çubuğunu/başlığını **o sanal ekrana** koyar mı?
2. OpenDeX'in açtığı `force_desktop_mode_on_external_displays`, telefonu gerçek bir monitöre takınca **istemeden** masaüstü moduna sokar mı?
3. Pencere boyutlandırma ve Geri hareketi iki sistem arasında çakışır mı?
4. Samsung One UI 8'de DeX açıkken OpenDeX oturumu bozulur mu?

Çıktı: `docs/DEVICE_COMPATIBILITY.md`'ye bir tablo + gerekiyorsa küçük düzeltmeler. **Not:** senin POCO X7 Pro'n Android 16 ama QPR3 masaüstü modu "desteklenen Pixel ve Samsung" için; Xiaomi'de olmayabilir → bu test için **Pixel ya da Samsung sahibi bir gönüllü** gerekir (GitHub'da "Device compatibility" sorun formu zaten var).

**(b) Belge — "Samsung DeX for PC'yi bıraktı; ne yapacaksınız?"**
Samsung, One UI 7 ve sonrasında DeX for PC'yi desteklemeyi bırakıyor ve kullanıcıları Link to Windows'a yönlendiriyor ✅. Bu kitle "DeX PC alternatifi" diye arıyor. Bir sayfa: kısa kurulum (5 adım), DeX ↔ OpenDeX farkları tablosu, sınırlar. Bu bir **pazarlama + destek metni**dir (README bölümü + `docs/FROM_DEX.md` + SSS), kod değil. Konumlandırma notu için §10.

### 1.3 Öneri 8 — "Sahneler" ne demek?

**Sahne = isim verilmiş bir çalışma düzeni.** Bir tıkla (ya da kısayolla) "bu uygulamalar, şu konumlarda, şu ses çıkışlarıyla" açılır. Bugün OpenDeX her uygulamanın son konumunu ayrı ayrı hatırlıyor (Workspace yerleşim hafızası); sahne bunu *birlikte ve adlı* yapar.

| Sahne | Uygulamalar ve yerleşim | Ses | Ek |
|---|---|---|---|
| **Ders** | Sol yarıda Zoom/Teams, sağ yarıda Notlar uygulaması | Zoom → PC; diğerleri → telefon | Bildirimler sessiz |
| **Yayın** | YouTube Studio büyük, Instagram küçük (PiP), Spotify | Spotify → İkisi | Ekran görüntüsü kısayolu açık |
| **Akşam** | Netflix tam ekran | Netflix → PC | Telefon ekranı kapalı |

- **Pencere modunda** sahne bir **Başlat kısayoludur / tepsi paneli düğmesidir** ("Ders sahnesini aç"); **Masaüstü modunda** DeX masaüstü düzenidir.
- Paylaşılabilir: sahne bir JSON dosyasıdır (tuş şablonlarında olduğu gibi içe/dışa aktarma zaten var).
- Efor: M (yerleşim + ses + kısayol; altyapı var).

### 1.4 Öneri 9 (yeniden tanımlandı) — APK sürükle-bırak yükleme

Senin tarifin: *APK'yı sürükle-bırak; yükleme yetkisi var mı bak; varsa kur; yoksa ya da hata verirse dosyayı normal dosya gibi telefona gönder, "kurulumu siz yapın" de ve telefondaki dosya yolunu göster; dosya hiç gitmediyse "yüklenemedi" de.* Karar ağacı:

```
APK bırakıldı  (.apk · ayrıca .apks / .xapk / .apkm paket dosyaları)
 │
 ├─ Dosya okunur mu? (boyut > 0, "PK" zip imzası)  ── hayır → "Dosya okunamadı"
 ├─ Telefon bağlı mı?                              ── hayır → "Telefon bağlı değil" (dosya silinmez)
 │
 ├─ DENE: adb install -r   (paket dosyaları için install-multiple)
 │     ├─ Başarılı → "Kuruldu ✓ <uygulama> — [Aç]"
 │     └─ Hata    → hata kodunu sade Türkçeye çevir + YEDEK YOL
 │
 └─ YEDEK YOL: dosyayı telefonun  İndirilenler/OpenDeX/  klasörüne normal dosya gibi gönder
       "Otomatik kurulamadı (neden). APK telefona gönderildi:
        /storage/emulated/0/Download/OpenDeX/uygulama.apk
        Telefonda Dosyalar uygulamasından açıp kurun."   [Yolu kopyala] [Klasörü aç]
       Gönderme de başarısızsa → "Yüklenemedi: <neden>" (dosya telefona ulaşmadı)
```

**"Yetki var mı baksın" nasıl yapılır?** ⚠️ Kurulum iznini önceden sorgulayan güvenilir bir adb çağrısı yok. Pratik çözüm **dene-ve-sınıfla**: kurulumu dener, hatayı yorumlarız. Xiaomi/HyperOS'ta "USB üzerinden yükle" ve "USB hata ayıklama (Güvenlik ayarları)" kapalıysa `INSTALL_FAILED_USER_RESTRICTED` döner ✅ ([APKMirror](https://www.apkmirror.com/?p=11711426)); mesaj bunu doğrudan söyler.

| Hata (adb) | Kullanıcıya | Yedek yol? |
|---|---|---|
| `INSTALL_FAILED_USER_RESTRICTED` | "Telefon USB ile kurulumu engelliyor (Xiaomi'de *USB üzerinden yükle* ayarını aç)" | Evet |
| `INSTALL_FAILED_VERIFICATION_FAILURE` / Play Protect | "Telefon güvenlik taraması kurulumu durdurdu" | Evet |
| `INSTALL_FAILED_ABORTED` | "Telefondaki onay penceresi reddedildi / zaman aşımı" | Evet |
| `INSTALL_FAILED_INSUFFICIENT_STORAGE` | "Telefonda yer yok" | Hayır (gönderme de başarısız olur) |
| `INSTALL_FAILED_ALREADY_EXISTS` / aynı sürüm | "Zaten kurulu" | Hayır |
| `INSTALL_FAILED_VERSION_DOWNGRADE` | "Telefonda daha yeni sürüm var" | Hayır |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | "Telefondaki kopya başka imzayla kurulmuş; önce kaldırın" | Hayır |
| `INSTALL_FAILED_DEPRECATED_SDK_VERSION` | "Uygulama bu Android sürümü için çok eski; kurulum engellendi" (+ geliştiriciler için `--bypass-low-target-sdk-block` ✅ [Bayton](https://bayton.org/android/android-14-minimum-sdk/)) | Hayır |
| `INSTALL_FAILED_NO_MATCHING_ABIS` / `OLDER_SDK` | "Bu telefon işlemcisine/sürümüne uygun değil" | Hayır |
| Diğer | Ham kodu göster + "Yedek yol" | Evet |

> 💡 Senin kuralın "hata verse de dosya gitsin" idi. Bunu **kurtarılabilir hatalarla sınırlamayı** öneririm (tablodaki "Evet" satırları): yer yok/uyumsuz paket gibi durumlarda dosyayı göndermek işe yaramaz ve telefonu doldurur. İstersen her hatada gönderecek şekilde basitleştiririm.

- **Nereye bırakılır:** Masaüstü modunda masaüstü / Dosyalar penceresi / herhangi bir pencere; Pencere modunda **Ana Sayfa penceresi ve hızlı panel**. **Uzantıya göre yönlendirme:** `.apk` (ve paket biçimleri) → bu akış; diğer dosyalar bir uygulama penceresine bırakılırsa → o uygulamada paylaş (Öneri 6).
- **Güvenlik/kapsam:** OpenDeX yalnızca *senin bıraktığın* dosyayı iletir; içeriği denetlemez (telefondaki Play Protect ayrıca tarar). Bu, "OpenDeX telefona kendi APK'sını kurmaz" ilkesini bozmaz; mesaj metninde netleştirilir. Telefonda onay penceresi açılabilir — arayüz "telefonda bir onay penceresi açılmış olabilir" ipucunu verir.
- Efor: **S-M**. Küçük, bağımsız; Pencere moduna bağlı değil.

### 1.5 Onaylananlar — özet

| # | Özellik | Karar | Yer (bkz. §9) |
|---|---|---|---|
| 2 | Kurulum sihirbazı + "neden çalışmıyor" tanısı + "sorun bildir" | Onaylandı | Paralel iz + Faz 1 (mod seçimi eklenir) |
| 3 | Çift yönlü pano + geçmiş | Onaylandı | Faz 2-3 (hızlı panelde "Pano" bölümü) |
| 4 | Pencere ekran görüntüsü | Onaylandı | Paralel iz (küçük) |
| 6 | Dosyayı pencereye bırak = o uygulamada paylaş | Onaylandı | Faz 4a (uygulama pencereleri) |
| 7 | Gizlilik modu / panik tuşu | Onaylandı | Faz 2 (kilit duyarlılığı) + global kısayol |
| 9 | APK sürükle-bırak (yeniden tanımlı) | Onaylandı | Paralel iz |
| Y6 | Kilit/uyku/sunum duyarlılığı (§6) | Onaylandı (2026-12-05) | Faz 2 (7 ile birlikte) |

---

## 2. Vizyon ve ilkeler

**Bugünkü his:** OpenDeX güçlü ama **ayrı bir dünya**: Windows'tan çıkıp onun masaüstüne giriyorsun. Phone Link ise Windows'un içinde yaşıyor ama uygulama başına sınırlı (Samsung'da en çok 5, diğerlerinde çoğunlukla 1 uygulama; yalnız seçili markalar ✅ [Microsoft](https://support.microsoft.com/en-us/help/4577325), [Samsung](https://www.samsung.com/us/support/answer/ANS10001340/)).

**Hedef his:** "Telefonumdaki uygulamalar Windows uygulamaları gibi: Başlat'ta var, görev çubuğunda kendi simgesiyle duruyor, bildirimleri Windows'ta geliyor. İstersem tam bir masaüstü de açabilirim."

**Altı ilke:**

1. **Windows'u taklit etme, onun yüzeylerini kullan.** Tepsi, bildirim merkezi, Başlat, görev çubuğu, Snap — hepsi gerçek.
2. **Bir oturum, iki sunum.** İki ayrı ürün değil; mod = pencerelerin nerede durduğu.
3. **Sessiz varsayılan, kullanıcı kontrolü.** Hiçbir şey sormadan Windows'a yayılma yok; her entegrasyon kapatılabilir.
4. **Güvenlik önce.** 5555 paneli, bildirim içeriği, OTP, protokol — hiçbiri sessizce zayıflamaz.
5. **OpenDeX çatısı.** Windows'ta görünen her şey (toast, ikon, panel) OpenDeX kimliğini taşır; telefon uygulamasının adı/ikonu içerikte görünür.
6. **Kademeli ve kurulumsuz-dostu.** Her faz tek başına değer verir; **taşınabilir sürümde de çalışır**.

**Dört kullanıcı:** (1) **Öğrenci** — ders, not, banka kodu, WhatsApp; hafif ve hızlı istiyor. (2) **Ofis çalışanı** — Slack/Teams/WhatsApp Web alternatifi; bildirimler ve pano. (3) **Geliştirici** — APK, ekran görüntüsü, log. (4) **Eski DeX kullanıcısı** — tam masaüstü istiyor.

---

## 3. Terimler sözlüğü — internette aramak için

> Aklındaki şeyin adını bulmak için. Soldaki İngilizce terimi aramaya yaz; "ne anlatır" sütunu hangi kapıyı açtığını söyler. Sonunda **aklındakini bana yaz**, spec'i ona göre kilitlerim.

### A. Windows yüzeyleri (OpenDeX'in "yapışacağı" yerler)

| Terim | Türkçe / ne anlatır | Arama ifadesi |
|---|---|---|
| **System tray / notification area** | Saatin yanındaki küçük ikon alanı ("bildirim alanı") | `Windows system tray app design guidelines` |
| **Tray flyout / system tray popup** | İkona tıklayınca ikonun hemen üstünde açılan küçük panel. **İstediğin "hızlı başlatıcı" budur.** | `Windows 11 system tray flyout window`, `tray popup app Tauri` |
| **Quick Settings (Hızlı Ayarlar)** | Wi-Fi/ses/pil düğmelerinin açtığı Windows panelinin resmî adı. **Üçüncü taraf kutucuk ekleyemez** (API bulunamadı ⚠️) | `Windows 11 Quick Settings add custom tile` |
| **Action Center / Notification Center** | Bildirimlerin biriktiği Windows paneli | `Windows notification center third-party apps` |
| **Toast notification / App notification** | Sağ altta çıkan Windows bildirimi; düğmeli, resimli, yanıt kutulu olabilir | `Windows app notifications toast content`, `toast inline reply` |
| **Jump List** | Görev çubuğu simgesine sağ tıklayınca çıkan kısayol menüsü | `Windows taskbar Jump List custom tasks` |
| **Taskbar overlay badge / taskbar progress** | Görev çubuğu simgesinin üstündeki okunmamış rozeti / altındaki ilerleme çubuğu | `ITaskbarList3 SetOverlayIcon`, `Tauri setOverlayIcon` |
| **AppUserModelID (AUMID)** | Windows'un bir uygulamaya verdiği kimlik: görev çubuğu gruplama, sabitleme, bildirim kimliği | `AppUserModelID taskbar grouping pin` |
| **Start menu shortcut / pinned app** | Başlat'ta ve aramada görünen kısayol | `create Start menu shortcut AppUserModelID` |
| **Widgets board** | Windows 11 pano paneli; **paketli (MSIX) uygulama + Adaptive Card** ister, bize uymaz | `Windows 11 third-party widgets Adaptive Cards` |
| **Send To / Share target** | Dosyaya sağ tık → Gönder / Paylaş menüsü | `Windows SendTo folder shortcut`, `share target desktop app` |
| **Command palette / launcher** | Kısayolla açılan arama kutusu (PowerToys Run, Flow Launcher) | `PowerToys Run plugin`, `Flow Launcher plugin` |
| **Mica / Acrylic** | Windows 11'in yarı saydam pencere zemin malzemeleri (flyout için Acrylic önerilir ✅ [Microsoft](https://learn.microsoft.com/windows/apps/design/signature-experiences/materials)) | `Fluent Design Mica Acrylic flyout` |
| **Global hotkey** | Uygulama odakta değilken bile çalışan kısayol | `Tauri global shortcut plugin` |

### B. Mod ve model terimleri ("iki mod"un adı)

| Terim | Ne anlatır | Örnek ürün |
|---|---|---|
| **Seamless mode (kesintisiz mod)** | Başka bir sistemdeki uygulamaların **ana sistemin yerel penceresi gibi** durması, masaüstünü/başlat düğmesini göstermemesi | Parallels **Coherence**, VMware **Unity** ✅ ([Parallels](https://kb.parallels.com/en/4670)) |
| **RemoteApp** | Uzak masaüstü sunucusundaki *tek bir uygulamanın* yerel pencerede açılması | Windows RDS RemoteApp (bu oturumda araştırılmadı) |
| **App streaming** | Telefon uygulamasının tek tek PC penceresine akıtılması | Phone Link "Uygulamalar", Chrome OS app streaming |
| **Windowed apps vs Desktop mode** | "Uygulamalar pencere" ↔ "tam masaüstü" ayrımı | Samsung DeX ↔ Link to Windows |
| **Companion app / tray utility** | Arka planda tepsiden yönetilen yardımcı uygulama | KDE Connect, birçok bulut istemcisi |
| **Picture-in-Picture (PiP)** | Küçük, üstte yüzen pencere (bizde: bağımsız OS penceresi) | OpenDeX PiP |
| **URI scheme / deep link / protocol activation** | `opendex://open?app=...` gibi bağlantıyla uygulamayı tetikleme | Windows protokol işleyicisi |
| **Single instance** | İkinci başlatmanın var olan örneğe komut iletip kapanması | `tauri-plugin-single-instance` |

### C. Referans ürünler (bakıp ilham alınacaklar)

| Ürün | Neden bak |
|---|---|
| **Chrome OS Phone Hub** | **En yakın örnek:** tepsi içinde telefon paneli — pil/sinyal, hotspot/sessize al/telefonu bul, son fotoğraf ve ekran görüntüleri, bildirimler (telefon adı başlıkta), uygulama akışı ✅ ([Google](https://support.google.com/chromebook/answer/10480029)) |
| **Phone Link / Link to Windows** | Windows'ta telefon: bildirimler, mesaj, fotoğraf sürükle-bırak (en çok 100 dosya, dosya başına 512 MB; telefondaki Galeri/Dosyalarım'dan; pencere küçülürse iptal) ✅ ([Microsoft](https://support.microsoft.com/en-gb/windows/apps/phonelink/file-drag-drop-in-link-to-windows-pre-installed)) |
| **KDE Connect** | Bildirim yansıtma + tepsi göstergesi (genel bilgi, bu oturumda araştırılmadı) |
| **macOS iPhone Mirroring / Continuity** | Telefonun pencere olarak Mac'te durması, bildirimlerin Mac bildirim merkezine düşmesi (genel bilgi) |
| **Samsung DeX, Motorola Ready For** | "Tam masaüstü modu" referansı |

### D. Mod adı adayları

| Aday (kolay mod / tam mod) | Artı | Eksi |
|---|---|---|
| 💡 **Pencere modu / Masaüstü modu** | Anlaşılır; marka riski yok; "uygulama = pencere" mesajı net | "Pencere" biraz sıradan |
| **Entegre mod / DeX modu** | Senin dilin; OpenDeX adıyla uyumlu | "DeX" Samsung'un ürün adı → marka riski (§12 R12); "entegre" soyut |
| **Uygulama modu / Masaüstü modu** | Phone Link'in "Uygulamalar"ıyla tanıdık | "Uygulama modu" her şeye benzer |
| **Kesintisiz mod (Seamless) / Masaüstü modu** | Teknik olarak doğru terim | Sıradan kullanıcıya yabancı |
| **Hafif mod / Tam mod** | Basit | İçeriği anlatmıyor, "hafif" = kısıtlı sanılır |
| **Yardımcı (Companion) mod / DeX modu** | Tepsi vurgusu | Anlam belirsiz |

---

## 4. Bugünün durumu: koddan bulgular

| # | Bulgu | Kanıt | Önemi |
|---|---|---|---|
| B1 | **Tek ana pencere** tüm DeX arayüzünü (masaüstü, alt bar, paneller) DOM olarak taşır; **PiP'ler ayrı OS pencereleri**: `WebviewWindow('os-window-<id>', { url: '/?pip=<id>', decorations:false, shadow:true, alwaysOnTop: yalnız sabitlenince })` | `window/titlebar/useOsWindowController.js:60` | ✅ Pencere modunun temeli hazır: PiP zaten "normal" bir Windows penceresi (kendi görev çubuğu düğmesi, Snap) |
| B2 | PiP **kendi JS dünyasında** yaşar (boş store); komutlar (telefona aktar, kapat, Workspace) **ana pencereye** `pipBridge` ile gider | `window/PipApp.jsx`, `window/pip/pipBridge.js` | ✅ Ana pencere "motor" olarak canlı kalmalı |
| B3 | **Ana pencere kapanınca uygulama + arka uç biter** (`ends_the_app("main")`); "tepsiye küçül" yok | `src-tauri/src/main.rs` | ✅ Pencere modu için değişmeli |
| B4 | **Tepsi:** yalnız "Göster/Gizle" ve "Çıkış"; **ikon atanmıyor** | `src-tauri/src/tray.rs` (`.icon` yok); `tauri.conf.json`'da `trayIcon` yok; Tauri'de yapıcı varsayılan ikon koymaz ✅ | ⚠️ İkon görünmüyor olabilir — gözle kontrol |
| B5 | **Yok:** tek örnek, otomatik başlat, protokol, bildirim eklentisi, global kısayol (`Cargo.toml`: yalnız shell, dialog, log) | `src-tauri/Cargo.toml` | ✅ Hepsi yeni Rust bağımlılığı (K10) |
| B6 | **MSI** Başlat kısayolu üretir ve `System.AppUserModel.ID = com.opendex.desktop` koyar; **taşınabilir zip'te kısayol yok** | WiX `main.wxs` | ✅ MSI'da toast kimliği hazır; taşınabilirde ilk açılışta kayıt gerek |
| B7 | **İndirmeler:** v0.9.3 portable **46**, MSI **12** | GitHub API `download_count` | ✅ Taşınabilir-önce tasarla |
| B8 | Bildirim modeli **toast'a hazır:** `app_name`, `title`, `text`, `category` (call dahil), `actions` (**reply** + `key_remote_input`) | `backend/app/schemas/notifications.py` | ✅ Yanıt altyapısı (RemoteInput) var; Windows tarafı eksik |
| B9 | **Bildirime tıklama = uygulamayı sanal ekranda aç** (Tier 0) hazır | bellek notu (device-verified) | ✅ Toast tıklaması aynı yolu kullanır |
| B10 | Paneller (Hızlı Ayarlar, Medya, Cihaz Merkezi, bildirimler, başlatıcı) yeniden kullanılabilir React bileşenleri | `taskbar/*` | ✅ Ama ana pencere store'una bağlı; hızlı panel ayrı JS dünyası → PiP gibi kendini doldurmalı |
| B11 | **Bellek:** 1080p60 HEVC penceresi WebView2'de 1.2-1.7 GB; boş sayfada HEVC hattı 126 MB; maliyet arayüz efektlerinde | `docs/research/WEBVIEW2_MEMORY.md`, bellek notu | ✅ N pencere = N webview; bütçe çalışması şart |
| B12 | Tauri `background_throttling` **Windows'ta desteklenmiyor**; gizli/küçültülmüş görünüm ~5 dk sonra kısılabilir/askıya alınabilir; "bekleyen WebLock" gibi geçici çözümler anılıyor | `tauri-utils` yapılandırma belgesi | ✅ **En büyük teknik risk** (§7.2) |
| B14 | Pencere simgesi hep **OpenDeX uygulama simgesi** (`window_icon.rs`, her pencere açılışında ve ölçek değişiminde yeniden kuruyor); ayrıca bütün pencereler **tek AUMID** altında → Windows hepsini **tek görev çubuğu düğmesinde** gruplar | `src-tauri/src/window_icon.rs`; Microsoft: aynı AUMID = aynı grup, pencereye ayrı AUMID = ayrı düğme ✅ | ✅ Play Store penceresinin OpenDeX simgesi göstermesinin nedeni: simge değiştirmek yetmez, **ayrı grup + simge** gerekir (§7.5) |
| B15 | Yeni: backend **güncelleme denetimi** (GitHub) hazır | `backend/app/updates/` | ✅ Tepsi menüsüne "Güncellemeleri denetle" eklenebilir |

---

## 5. Ürün tasarımı

### 5.1 İki mod — tanım

| | Pencere modu | Masaüstü modu |
|---|---|---|
| Ana yüzey | Tepsi ikonu + **hızlı panel** + **Ana Sayfa** penceresi | Tam ekran DeX masaüstü |
| Uygulama açılışı | Kendi **OS penceresi** (PiP türevi) | DeX penceresi |
| Görev çubuğu | Windows'unki; **uygulama başına** düğme ve simge | OpenDeX alt barı |
| Alt-Tab, Snap, sanal masaüstü | **OS yerel** | DeX içi |
| Bildirimler | **Windows toast** | DeX merkezi |
| Başlatıcı | Başlat/arama, tepsi paneli, kısayol | DeX başlatıcı |
| Varsayılan kimler için | Yeni kullanıcı 💡 | Mevcut kullanıcı (bozulmaz) |

### 5.2 "Bir oturum, iki sunum" ve geçişler

- **Oturum** (telefon bağlantısı, pencere listesi, ses yolları, ayarlar) moddan bağımsızdır. Mod = pencerelerin **ev sahibi**: DeX masaüstü ya da kendi OS penceresi.
- **Pencere → Masaüstü ("Masaüstü modunu aç"):** ana pencere tam ekran açılır; açık uygulama pencereleri sırayla **masaüstüne alınır** (bugünkü "PiP'ten masaüstüne dön" yolu ✅ var), ekran konumu masaüstü konumuna eşlenir; akış yeniden başlamaz (aynı oturum).
- **Masaüstü → Pencere ("Pencere moduna geç"):** masaüstü pencereleri sırayla **dışarı çıkarılır** (bugünkü PiP'e çıkarma ✅), ana pencere tepsiye gizlenir.
- **Karma zaten mümkün:** Masaüstü modunda tek bir pencereyi PiP yapmak bugün de var.
- **Kalıcılık:** son mod hatırlanır; uygulama başına son konum/boyut modla birlikte saklanır.
- **Kenar durumlar:** geçiş sırasında telefon kopması (pencereler "bekle" durumuna geçer, mevcut davranış), bir pencere telefona aktarılmışken geçiş (aktarım durumu korunur, "geri al" perdesi yeni sunumda da çıkar), çok monitör (pencere hangi monitördeyse orada kalır).

### 5.3 İlk açılış sihirbazı (Öneri 2 ile birleşir)

1. **Bağlan** (QR / USB) — bugünkü akış, ilk pencere ≤ 60 sn hedefi.
2. **Nasıl kullanacaksın?** İki kart (Pencere modu / Masaüstü modu), önizleme görselleriyle; sonradan değiştirilebilir.
3. **Windows'a yerleş (isteğe bağlı, tek tek onay):** Windows ile başlat · bildirimleri Windows'a gönder · Başlat'a kaydet (taşınabilir sürümde) · uygulama simgesini görev çubuğuna sabitle.
4. **Tepsi ikonu ipucu:** Windows 11 yeni tepsi ikonlarını varsayılan olarak **taşma menüsüne (^)** koyar ve uygulama kendini oraya sabitleyemez ⚠️ → sihirbaz kısa bir görselle "ok'a tıkla, OpenDeX'i sürükleyip çıkar" der.
5. **"Çalışıyor mu?" kontrolü:** `DEVICE_CHECKLIST.md`'deki kontroller ürüne çevrilir; başarısız olan adım için tanı + "sorun bildir" (hazır GitHub sorun taslağı, göndermeden önce sen okursun).

### 5.4 Tepsi ikonu

- **Durumlar:** gri (telefon yok) · animasyonlu (bağlanıyor) · renkli (bağlı) · rozet noktası (okunmamış bildirim) · uyarı (ısınma, 5555 açık) · güncelleme noktası.
- **İpucu:** "POCO X7 Pro · %74 · USB · 3 pencere".
- **Sol tık:** hızlı panel · **çift tık:** Ana Sayfa · **sağ tık menüsü:** Ana Sayfa, Masaüstü modunu aç, Bağlantıyı kes, Güncellemeleri denetle, Ayarlar, Çıkış.
- **Önkoşul:** ikonun gerçekten atanması (B4).

### 5.5 Hızlı panel (flyout) — "sakin panel"

> **Revizyon 3 (2026-12-05):** bu bölümün yerini **`FLYOUT_TASARIMI.md`** aldı. Panel sıfırdan tasarlandı: üç sekme (Uygulamalar · Telefon · Pencere), sabit 376 × 560 boyut, altta Pencere modu | Masaüstü modu anahtarı, bağlı değilken sekmesiz tek görünüm. Aşağıdaki metin tarihçe olarak duruyor.

**Karar:** Windows'un Wi-Fi/ses/pil paneline giremeyiz (§7.6); saatin yanında **kendi ikonumuz + kendi panelimiz** olur ve Windows panelleri gibi görünür/davranır. Yeni bir şey sıfırdan yazılmaz: içerik mevcut *Hızlı kontrol merkezi*, uygulama başlatıcısı ve *DeX ayarları* bileşenlerinden gelir (B10; kutucuklar: Wi-Fi, Bluetooth, Mobil veri, Fener, Sessiz mod, Zil sesi, Ekran gücü, Ekran uyanık, DeX hızlı ayarları, Çok kanallı mikser, Pil).

**Sıkmama ilkeleri (tasarımın omurgası):**
1. Varsayılan görünümde **en çok 4 blok**; boş blok (medya, bildirim) **gizlenir**.
2. Anahtarlar **yalnız simge**; ayrıntı isteyince açılır (üstüne gel / uzun bas / sağ tık / ›).
3. **Tek birincil eylem:** "DeX moduna geç". Geri kalan her şey sakin, ikincil.
4. Son açılan/kapanan blok hatırlanır (katlanır bölümler).
5. Yalnız `transform/opacity` animasyonu (proje kuralı), 150-200 ms; azaltılmış harekete saygı.
6. Klavye ile tam gezinti, ekran okuyucu etiketleri, %125-200 DPI.

**Bağlı görünüm:**

```
┌─────────────────────────────────────────┐
│ ◉ POCO X7 Pro · USB 🔒 · %74 · 36°  [⚙] │  ① durum başlığı (tek satır)
│                    [ ⤢ DeX moduna geç ] │
├─────────────────────────────────────────┤
│ (Wi-Fi) (BT) (Veri) (Ses) (Sessiz) (Fener) │  ② simge şeridi — yalnız simge
│            ▲ Ses'in üstüne gelince:      │
│            ┌─────────────────────┐       │     balon sürgü, yerleşim kaymaz
│            │ ──────●──────  62%  │       │
│            └─────────────────────┘       │
├─────────────────────────────────────────┤
│ ▶ Parça adı — Sanatçı         ⏮  ⏯  ⏭  │  ③ medya (yalnız bir şey çalarken)
├─────────────────────────────────────────┤
│ 🔍 Uygulama ara…                         │  ④ uygulamalar
│ [YT] [WA] [IG] [Mağaza] [Chrome]         │    sabitler + son kullanılanlar
│ [Maps] [Kamera] [Not]     [ Tümü ▸ ]     │
│ Telefonda açık: Instagram  [PC'ye getir] │    (varsa)
├─────────────────────────────────────────┤
│ Görüntü · Dinamik · 200 DPI · 30 FPS   ▾ │  ⑤ hızlı DeX ayarları (katlanır)
├─────────────────────────────────────────┤
│ 📁 Dosyalar  📷 Ekran  🔔 3  ⟳ Güncelle  │  ⑥ alt şerit
└─────────────────────────────────────────┘
```

**① Durum başlığı.** Telefon adı, bağlantı türü ve güvenlik rozeti (**USB 🔒** · **kablosuz — şifreli** · **5555 — açık ⚠️ [Kapat]**; mevcut 5555 güvenlik akışı), pil ve ısı küçük harflerle. Sağda ⚙ (ayarlar) ve **"DeX moduna geç"**: tek tıkla Masaüstü moduna geçer (§5.2: açık pencereler masaüstüne alınır, akış kesilmez).

**② Simge şeridi (6-7 simge).** Wi-Fi · Bluetooth · Mobil veri · **Ses** · Sessiz mod · Fener (+ "⋯" taşma menüsünde Zil sesi, Ekran gücü, Ekran uyanık, Pil).
- Durum **simgenin kendisinde** okunur: açık = dolu/vurgu rengi, kapalı = soluk; küçük nokta "ayrıntı var" der. Üstüne gelince ipucu: ad + durum ("Wi-Fi · Açık · Ev_Ağı", "Bluetooth · 2 cihaz bağlı").
- **Tek tık** aç/kapat. **Sağ tık / uzun basış / küçük ›** ayrıntıyı açar: Wi-Fi ağları, Bluetooth cihazları, pil sağlığı (mevcut ayrıntı görünümleri yeniden kullanılır, panel içinde, "geri" okuyla).
- **Ses:** üstüne gelince (ya da klavye odağı, ya da fare tekerleği) simgenin yanında bir **balon sürgü** açılır; ayarlanır; çıkınca kapanır. 💡 Satır içinde genişlemek yerine **balon** öneriyorum: yerleşim kaymaz, diğer simgeler zıplamaz (K16). 120 ms gecikme + "hover köprüsü" (imleç balona geçerken kapanmasın). Tekerlek ±5, tıklama sessize alır. Hangi ses: telefonun **medya sesi** (mikserdeki "Medya sesi"); balonun yanındaki "⋯" **çok kanallı mikseri** ve **ses çıkışını (Telefon / DeX / İkisi)** açar.

**③ Medya.** Yalnız bir şey çalarken görünür (kapak + parça + ⏮ ⏯ ⏭); çalmıyorsa blok hiç yer kaplamaz.

**④ Uygulamalar.** Arama kutusu panel açılınca odakta (yazmaya başla → süz). Altında 8 hücre: **önce flyout'a sabitlenenler, sonra son/sık kullanılanlar** (başlatıcının kullanım sıklığı hesabı zaten var). "Tümü ▸" tam çekmeceyi açar. **Sağ tık:** *Flyout'a sabitle* · *Windows'a ekle (Başlat/görev çubuğu)* · *Telefonda aç*. Telefonda zaten açık olanlar küçük rozetle işaretlenir; tıklamak **PC'ye getirir** (§6 Y4).

**⑤ Hızlı DeX ayarları.** Kapalıyken tek satır özet ("Dinamik · 200 DPI · 30 FPS"); açılınca yalnız en sık 5 ayar: **çözünürlük kipi, DPI, FPS, ses çıkışı varsayılanı, telefona aktarma kipi (tam ekran/serbest)**; altta "Tüm ayarlar ▸" (mevcut DeX ayarları). Hepsi `DexSettings`'ten gelir; yeni ayar yazılmaz.

**⑥ Alt şerit.** Dosyalar · Ekran görüntüsü · **Bildirimler** (rozetli; tıklayınca panel içi liste — Windows bildirimi zaten görünür olduğundan **varsayılan kapalı** blok) · Güncellemeler (yeni sürümde nokta). Gerisi (pano geçmişi, fotoğraf şeridi, kamera…) aynı şeride ya da "⋯"ye eklenir; **şerit hiçbir zaman 5 simgeyi geçmez.**

**Bağlı değil görünümü** (aynı bileşen; ayrı bir "bağlan ekranı" yazılmaz):

```
┌─────────────────────────────────────────┐
│ ○ Telefon bağlı değil                    │
│   Telefonu USB ile tak ya da kodla bağlan│
│   [ Telefona bağlan ]                    │
│   Kayıtlı: ◉ POCO X7 Pro (Wi-Fi) [Bağlan]│  5555 ise güvenlik paneli çıkar
├─────────────────────────────────────────┤
│ Uygulamalar — bağlanınca açılır          │
│ [YT] [WA] [IG] [Mağaza] …                │  tıklayınca "bekleyen" listesine girer
└─────────────────────────────────────────┘
```

**Aç/kapat:** tepsi sol tık, genel kısayol (K9), Esc, odak kaybı; tepsi tıklaması ile odak kaybı yarışı için ~150 ms bastırma ⚠️.
**Konum:** tepsi olayının `rect` bilgisinden ✅; görev çubuğu alt/üst/yan ve otomatik gizleme için çalışma alanına sıkıştırılır; çok monitörde ikonun monitöründe; DPI monitör başına.
**Görsel dil:** Fluent ✅ — üst katman **8 px köşe**, flyout için **Acrylic**; Mica/Acrylic/Tabbed efektleri Tauri çekirdeğinde (Windows 11; Windows 10'da düz zemin). Gölge, 1 px kenar, açık/koyu tema ve vurgu rengi. Genişlik ~360 px; yükseklik çalışma alanının ≤%70'i.

### 5.6 Windows bildirimleri (OpenDeX çatısı altında)

```
┌──────────────────────────────────────────────┐
│ [WA]  Ayşe                                 ⋯ │  simge = telefon uygulaması; üst satır = gönderen
│       Akşam gelir misin?                     │  gövde (≤3 satır)
│       WhatsApp · POCO X7 Pro · OpenDeX       │  atıf satırı: hangi uygulama, hangi telefon
│       [ Yanıtla ]  [ Aç ]  [ Okundu ]        │  düğmeler
└──────────────────────────────────────────────┘
```

- **Kimlik:** Windows ayarlarında tek satır "OpenDeX" görünür (AUMID); telefon uygulamasının adı/ikonu içerikte. Uygulama bazlı susturma/kural **OpenDeX içinde** yapılır (Windows tek satırı susturur).
- **Düğmeler:** `Aç` (Tier 0 yolu ✅), `Okundu`, `Yanıtla` (§7.4: ilk sürümde küçük bir yanıt penceresi; satır içi yanıt sonraki aşama), arama için `Sustur` / `Reddet` (§6 Y8, deneysel).
- **Gruplama ve temizleme:** `grup = paket`, `etiket = bildirim kimliği`; telefonda bildirim silinince Windows'taki toast da silinir (WinRT `History.Remove` ⚠️ — resmî eklenti sunmuyor olabilir).
- **Kurallar:** uygulama başına aç/kapat, çalışma saatleri, anahtar kelime vurgusu/susturma, **içeriği gizle** ("Yeni mesaj" yaz), tekrarları engelle.
- **Sunum / oyun / kilit:** Windows tam ekran oyun ve sunum ayarında toast'ları kendisi bastırır; `SHQueryUserNotificationState` ile durum sorulabilir ✅ (tam ekran uygulama başlangıcı için olay yok, bildirim anında sorulur). **Ekran paylaşımı** (Teams/Zoom) bunlara girmez → "ekran paylaşılırken içeriği gizle" seçeneği 💡.
- **Phone Link çakışması:** ikisi de kuruluysa aynı bildirim iki kez çıkabilir; ayarlarda kısa uyarı.

### 5.7 Başlatıcılar — "telefon uygulaması = Windows uygulaması"

| Yüzey | Nasıl | Not |
|---|---|---|
| **Başlat / arama** | Her seçili telefon uygulaması için `.lnk` (`opendex.exe --open-app com.whatsapp`), kendi simgesiyle, kendi AUMID'iyle | İsim: **"WhatsApp (Telefon)"**; simge köşesinde küçük telefon rozeti 💡 |
| **Görev çubuğu** | Pencere modunda her uygulama kendi düğmesi/simgesiyle; **sabitlenebilir** ✅ (pencereye açık AUMID + `RelaunchCommand` — Microsoft'un örnek senaryosu tam olarak "birçok sanallaştırılmış uygulama, ayrı sabitlenebilir") | Win7+ ✅ |
| **Rozet + ilerleme** | Okunmamış sayısı rozeti (Tauri `set_overlay_icon` ✅ 2.2+, **grup başına**, küçük simge ayarında yok sayılır, Explorer yeniden başlayınca tekrar uygulanmalı); dosya aktarımı ilerlemesi (`setProgressBar`) | ✅ doğrulandı |
| **Jump List** | "Son kullanılan uygulamalar", "Ekran görüntüsü al", "DeX modunu aç" | M |
| **Protokol** | `opendex://open-app?package=…` — yalnız **güvenli fiiller** (§7.8) | |
| **Komut satırı** | `--open-app`, `--minimized`, `--mode=window\|desktop` | Tek örnek yönlendirmesi |
| **Genel kısayol** | Hızlı paneli aç; "uygulama ara" paleti | K9 |
| **Gezgin** | "Telefona gönder" (SendTo kısayolu) | S; bkz. §6 Y9 |

> **Seçici ol:** 200 uygulamayı Başlat'a dökme. Varsayılan: kullanıcı "Windows'a ekle" der (hızlı panelde/başlatıcıda sağ tık); sihirbaz en sık kullanılan 5'i önerir. Ayarlarda "Hepsini kaldır". Kaldırma (MSI) bizim oluşturduğumuz kısayolları silmez → ayrı temizleme ve belge notu.

### 5.8 Uygulama penceresi (Pencere modu)

| Konu | Davranış |
|---|---|
| Başlık | İnce (bugünkü PiP başlığı): Geri · Ses · Aktar · Hub · **"DeX masaüstüne al"** · küçült/büyüt/kapat |
| Görev çubuğu | Kendi düğmesi; **telefon uygulamasının simgesi** (pencere başına `setIcon`), başlık = uygulama adı; kendi AUMID'i → sabitlenebilir |
| Snap / Alt-Tab / sanal masaüstü | **İşletim sistemi yerel** |
| Hep üstte | Kapalı; "sabitle" ile açılır (bugünkü davranış) |
| Kapat (X) | Uygulamayı **telefonda park et** (mevcut `CLOSE_KEEPS_APP`); "tamamen kapat" ayrı |
| Dosya bırakma | Dosya → o uygulamada paylaş (Öneri 6); `.apk` → yükleme akışı |
| Ses | Pencere başına ses yolu (mevcut) |
| Boyut/DPI | PiP'in bugünkü "DeX'teki resmin boyutunda aç" davranışı + uygulama başına hafıza |
| Bildirim tıklaması | İlgili uygulamanın penceresini açar/öne getirir |
| Tüm pencereler kapanınca | Süreç tepside kalır |

### 5.9 Ana Sayfa penceresi ("normal uygulama gibi")

```
┌ OpenDeX ───────────────────────────────────────────── ─ □ ✕ ┐
│  ◉ POCO X7 Pro · USB 🔒 · %74              [ Bağlantıyı kes ]  │
│  ┌──────────────────────┐ ┌──────────────────────────────┐  │
│  │ ◉ Pencere modu       │ │ ○ Masaüstü modu              │  │
│  │ Uygulamalar Windows  │ │ Tam masaüstü: görev çubuğu,  │  │
│  │ penceresi olarak     │ │ simgeler, paneller            │  │
│  │ [ Etkin ]            │ │ [ Masaüstü modunu aç ]        │  │
│  └──────────────────────┘ └──────────────────────────────┘  │
│  Uygulamalar   🔍 ara…                                         │
│  [YT] [WA] [IG] [Chrome] [Maps] [Telegram] …                   │
│  Hızlı: [Dosyalar] [Ekran görüntüsü] [APK yükle] [Güncellemeler]│
└────────────────────────────────────────────────────────────────┘
```
Bugünkü uygulama başlatıcısının (arama öncelikli çekmece) bu pencerenin içeriği olması en ucuz yoldur.

### 5.10 Masaüstü modu — değişen/değişmeyen

Değişmez: bugünkü DeX deneyimi. Eklenenler: "Pencere moduna geç" düğmesi, tepsi ve (isteğe bağlı) Windows bildirimleri. Ana pencere kapatma davranışı ayara bağlı ("tepsiye küçül" varsayılan açık 💡).

### 5.11 Sabitli uygulamaya basınca, telefon bağlı değilse

Görev çubuğuna (ya da Başlat'a) sabitlenmiş "Play Store"a basıldığında:

```
"Play Store" tıklandı
 ├─ OpenDeX kapalı  → tepside başlar (tek örnek), isteği alır
 ├─ Telefon bağlı   → uygulama penceresi açılır (açılış kuyruğu kuralı, aşağıda)
 └─ Telefon bağlı değil → "Telefona bağlan" ekranı
        "Play Store'u açmak için telefona bağlan"      bekleyen: [Play Store]
        [USB] [Kodla] [Kayıtlı: POCO X7 Pro ▸ Bağlan]  (5555 ise güvenlik paneli çıkar)
        bağlanınca → bekleyen uygulamalar açılır
```

- **Bağlan ekranı = flyout'un "bağlı değil" görünümü** (§5.5) — merkezde küçük pencere olarak da, tepsiden de aynı bileşen. İki ayrı ekran yazılmaz.
- **Bekleyen liste en çok 3 uygulama** (senin kuralın): 4.'yü eklemeye çalışınca "Bağlanınca en çok 3 uygulama açılır; gerisini bağlandıktan sonra aç" uyarısı. Bekleyenler ekranda çip olarak görünür, tek tek çıkarılabilir. Aynı uygulama iki kez eklenmez. 60 sn içinde bağlanılmazsa ya da pencere kapatılırsa liste temizlenir.
- 💡 **Ek güvenlik: açılış kuyruğu.** Bağlandıktan sonra bile aynı anda **en çok 2 uygulama başlatılır**, diğerleri "sırada" bekler; sıradaki, öncekinin ilk görüntüsü gelince başlar (her pencere telefonda ayrı sanal ekran + encoder açar: 7 pencere aynı anda telefonu sıkar). Telefon ısındıysa (mevcut *Telefon Yükü* verisi) eşik 1'e düşer. Hızlı tıklama fırtınalarını da bu kuyruk yutar. Sayılar (3 / 2) ayarlardan değişir (K14).
- Pencerelerin toplam üst sınırı ayrı: mevcut encoder kapasitesi (`encoder_limit_hit`).

### 5.12 Kapatma (X) davranışları

| Yüzey | X ne yapar | Not |
|---|---|---|
| **Uygulama penceresi** (Pencere modu) | Uygulamayı **telefonda park eder** (mevcut `CLOSE_KEEPS_APP`) | Değişmez |
| **Ana Sayfa penceresi** | Yalnız pencereyi kapatır; OpenDeX tepside kalır | |
| **DeX masaüstü penceresi** | 💡 **Tamamen kapatmaz:** DeX masaüstü kapanır, açık uygulamalar **Pencere moduna çıkar**, OpenDeX tepside devam eder. Tam çıkış: tepsi menüsü → *Çıkış*. | Soruyu şöyle anladım: *"DeX'te X'e basınca uygulama tamamen mi kapansın? Kullanıcı pencere modunda kalmak isteyebilir."* — Evetse, önerim "kapanmasın, Pencere moduna dönsün". **Yanlış anladıysam düzelt (K15).** |
| DeX'te hiç uygulama açık değilse | Doğrudan tepsiye iner | Sorulacak bir şey yok |
| İlk kez | Küçük soru: **[Pencere moduna geç] [Tamamen kapat] [Vazgeç]** + ☐ "Hatırla" | Yanlışlıkla X tüm oturumu bitirmesin |

---

## 6. Yaratıcı öneriler (senin dediklerinin ötesinde)

Ölçüt: **kullanıcıyı çeken + OpenDeX'in kimliğine (yerel, gizli, uygulama başına pencere) uyan + gerçek bir sürtünmeyi silen**. Puanlar benim değerlendirmem (★ 1-5).

| # | Fikir | Çekicilik | Efor | Risk | Not |
|---|---|---|---|---|---|
| **Y1** | Başlat/görev çubuğunda **gerçek uygulama** hissi (rozet, ilerleme, Jump List, "(Telefon)" simgesi) | ★★★★★ | M-L | düşük | §5.7; Pencere modunun kalbi |
| **Y2** | **Doğrulama kodu yakalayıcı** | ★★★★★ | S-M | **yüksek (Android 15+)** | **Önce deneme** |
| **Y3** | **Sihirli aktarım:** telefonda çekilen ekran görüntüsü/foto PC panosunda; fotoğraf şeridi (sürükle-bırak) | ★★★★ | M | düşük-orta | Phone Link'in sevilen özelliği |
| **Y4** | **Devam et:** telefonda açık uygulamayı tek tıkla PC penceresine getir | ★★★★ | S-M | düşük | Mevcut "geri al" yolunu keşfedilebilir yapar |
| **Y5** | **Bildirim devri:** PC'de aktifken telefon susar, ayrılınca normale döner | ★★★★ | M | orta (DND geri yükleme) | Deneysel, açık onaylı |
| **Y6** | **Kilit/uyku/sunum duyarlılığı:** PC kilitlenince akışlar durur, ses kısılır; açılınca devam | ★★★★ | M | düşük | ✅ **Onaylandı.** Pil/ısı + gizlilik; Öneri 7 ile birleşir |
| **Y8** | **Arama bildirimi:** kim arıyor + Sustur/Reddet | ★★★ | S-M | orta (⚠️ doğrulanmadı) | Deneysel |
| **Y9** | **Gezgin'de "Telefona gönder"** (+ moonshot: "Telefonum" klasörü) | ★★★★ (★★★★★ moonshot) | S (moonshot XL) | düşük (moonshot yüksek) | Cloud Files API |

### Y1 — Gerçek uygulama hissi (ayrıntı)
**Neden çeker:** Kullanıcı "OpenDeX açmak" yerine "WhatsApp'ı açmak" ister. Başlat'ta `WhatsApp (Telefon)` yazıp Enter → pencere. Görev çubuğunda kendi simgesi, okunmamış rozeti, dosya aktarırken ilerleme çubuğu. **Nasıl:** §5.7 + §7.5. **Kabul ölçütü:** Windows aramasında uygulama adı bulunur; sabitlenen simge OpenDeX kapalıyken tıklanınca OpenDeX'i başlatıp uygulamayı açar; rozet telefondaki okunmamışla eşleşir. **Risk:** sabitleme/AUMID davranışı Windows 11'de deneme ister ⚠️.

### Y2 — Doğrulama kodu yakalayıcı (ayrıntı + dürüst engel)
**Fikir:** Telefona gelen SMS/uygulama bildiriminden 4-8 haneli kodu bul → Windows bildirimi "Doğrulama kodu **482 913** [Kopyala]" (+ isteğe bağlı otomatik panoya kopyala, 60 sn sonra panodan sil). Banka/e-Devlet/alışveriş için günlük değer.
**Neden boşluk var:** Chrome'un telefondan masaüstüne kod aktarımı yalnız Chrome'da ve **WebOTP destekleyen sitelerde** çalışıyor ✅ ([Chrome](https://developer.chrome.com/docs/identity/cross-device-webotp)); diğer durumlarda elle kopyalama.
**Engel ✅:** **Android 15, doğrulama kodu içeren bildirimleri "hassas" işaretleyip güvenilmeyen bildirim dinleyicilerinden gizliyor** ("hassas bildirim içeriği gizlendi" yer tutucusu); KDE Connect ve Phone Link bundan etkilendi, Android 16 kilit ekranında da gizliyor ([Android Authority](https://androidauthority.com/android-15-sensitive-notifications-3416414), [KDE hata kaydı](https://bugs.kde.org/show_bug.cgi?id=495146)). Bizim dinleyicimiz telefonda **kabuk kimliğiyle** çalışan sistem dinleyicisi; gizlenip gizlenmeyeceği **bilinmiyor** ⚠️.
**Deneme (S, Faz 0):** POCO X7 Pro'da (Android 16) kendine bir kodlu SMS gönder; daemon'un gördüğü `text`'e bak. **Yedek plan:** kabuk, `content://sms` sorgusuyla son SMS'i okuyabiliyorsa ⚠️ (HyperOS kısıtlayabilir) kodu oradan al. **İkisi de olmazsa** özelliği vaat etmeyiz.
**Gizlilik:** kod yalnız bellekte işlenir, **günlüğe yazılmaz** (mevcut ilke: bildirim metni loglanmaz), regex yerelde, panoya kopyalama açık onaylı, otomatik silme.

### Y3 — Sihirli aktarım
**Fikir:** Telefonda güç+ses ile ekran görüntüsü alırsın → birkaç saniye içinde PC'de bildirim "Ekran görüntüsü alındı [Panoya kopyala] [Kaydet]" (isteğe bağlı otomatik panoya). Hızlı panelde **son 8 fotoğraf/ekran görüntüsü şeridi**; Word'e/Discord'a/Gezgin'e **sürükle-bırak**. Phone Link'te bu özellik var ama sınırlı (en çok 100 dosya, 512 MB, yalnız telefondaki Galeri/Dosyalarım'dan, pencere küçülünce iptal ✅); bizim dosya yöneticimiz yeniden başlatılabilir aktarım ve küçük resim önbelleğine sahip.
**Nasıl:** telefonda `Pictures/Screenshots` ve `DCIM/Camera` klasörünü izle (daemon olayı ya da kısa aralıkla yeni dosya bakışı) → `adb pull` → önbellek → Windows'a sürükleme için yerel dosya yolu ⚠️ (Tauri'de sürükleme-çıkarma için ek eklenti gerekebilir). **Kabul:** ekran görüntüsünden ≤3 sn içinde bildirim. **Risk:** pil/okuma maliyeti → yalnız bağlıyken, ayarlı; gizlilik → yalnız yerel, açık onay.

### Y4 — Devam et (Continue)
**Fikir:** Hızlı panelde "Telefonda açık: Instagram [PC'ye getir]"; PC'deki pencerede "Telefona aktar" zaten var. İkisi birlikte Apple "Continuity" duygusu. **Nasıl:** telefondaki görevler listesi zaten okunuyor (arka uçta telefon görevleri); `reclaim` yolu var. **Efor S-M.**

### Y5 — Bildirim devri (deneysel)
**Fikir:** PC'de aktifken telefonun titremesi/çalması gereksiz (bildirim PC'ye geliyor). OpenDeX telefonu "Rahatsız etme"ye alır; PC kilitlenir/uykuya geçer/OpenDeX kapanırsa **eski duruma döndürür**. **Teknik:** `adb shell cmd notification set_dnd priority|off` ✅ (forum + AOSP kaydı; Android 16'da **doğrulanmadı** ⚠️). **Güvenlik:** çökme/kopma durumunda DND'de takılı kalma en büyük risk → "telefonda değiştirdiğimiz ayarlar" kaydı (mevcut *phone footprint*) + her açılışta temizlik (5555 kapatmada yaptığımız gibi); çağrıları ve yıldızlı kişileri hariç tut; açık onaylı, varsayılan kapalı.

### Y6 — Kilit/uyku/sunum duyarlılığı (✅ onaylandı)
**Fikir:** Windows kilitlenince (Win+L) veya uykuya geçince: akışlar durur (telefon ısınmaz, pil harcanmaz), ses kısılır, toast içeriği gizlenir; açılınca kaldığı yerden devam. **Teknik:** oturum kilit/açma bildirimi (WTS) ve güç olayları; sunum durumu için `SHQueryUserNotificationState` ✅. Öneri 7'nin (panik tuşu) "otomatik" yarısıdır.

### Y9 — Gezgin entegrasyonu
- **Hemen (S):** `%APPDATA%\Microsoft\Windows\SendTo` içine kısayol → dosyaya sağ tık → Gönder → **OpenDeX (telefona)** → `Download/OpenDeX/`'e gider, bildirim "3 dosya gönderildi [Yolu kopyala]".
- **Moonshot (XL):** Gezgin'in sol bölmesinde **"Telefonum"** klasörü — Windows **Cloud Files API** (OneDrive'ın kullandığı yerleşik mekanizma; sürücü kurulumu gerekmez) ile, dosyalar istendikçe iner ✅ API var ([Microsoft](https://learn.microsoft.com/windows/win32/cfapi/build-a-cloud-file-sync-engine)). Büyük dosyada örtük indirme güvenilirliği sorun olabilir; adb hızı sınırı; küçük resimler. **Rakipte yok**, ama büyük iş: yalnızca ilk beş faz değer ürettikten sonra.

---

## 7. Teknik mimari ve fizibilite

### 7.1 Genel şema

```
               ┌──────────────────────── Rust kabuğu (Tauri) ────────────────────────┐
 Windows ◄─────┤ tepsi · tek örnek · otomatik başlat · protokol (opendex://) ·        │
 (Başlat,      │ bildirim köprüsü · AUMID/Jump List/rozet · oturum olayları            │
  görev        └───────────────┬─────────────────────────────┬────────────────────────┘
  çubuğu,                      │ Tauri komut/olayları         │ sidecar 127.0.0.1:8710
  bildirimler)    ┌────────────▼───────────┐          ┌──────▼───────┐
                  │ MOTOR penceresi        │◄── WS ───│ Backend      │── adb/scrcpy ──► Telefon
                  │ (ana pencere: gizli ya │          │ (Python)     │
                  │  da DeX masaüstü)      │          └──────────────┘
                  │ store · olay akışı ·   │
                  │ ses oynatıcı           │
                  └──┬───────┬───────┬─────┘
          ┌──────────▼┐  ┌───▼─────┐ ┌▼────────────────┐
          │Hızlı panel│  │Ana Sayfa│ │Uygulama pencere │ ×N  (PiP'ten türeyen)
          └───────────┘  └─────────┘ └─────────────────┘
```

Yeni giriş yolları `main.jsx`/`App.jsx` içinde `?flyout=1`, `?home=1` gibi (bugünkü `?pip=`, `?wspip=`, `?pipghost=` ✅ gibi).

### 7.2 Motor penceresi ve yaşam döngüsü — **en büyük risk**
- Pencere modunda ana pencere gizlenir ama **store + olay akışı + ses oynatıcı** orada. Tauri'nin `background_throttling` seçeneği **Windows'ta desteklenmiyor** ✅; tarayıcı varsayılanı gizli/küçültülmüş görünümde zamanlayıcıları kısar ve ~5 dk sonra görünümü askıya alabilir ✅ (Tauri belgesi "bekleyen WebLock işlemi gibi çözümler yeterli olabilir" diyor). Sesli sayfalar genelde kısılmaz ama **bu doğrulanmadı** ⚠️.
- **Faz 0 denemesi (1 gün):** gizli ana pencere + ses + olay akışı, 20-30 dk: olaylar akıyor mu, ses kesiliyor mu? Aday çözümler: (1) uzun tutulan **Web Lock**; (2) **1×1 piksel, saydam, görev çubuğunda görünmeyen ama "görünür"** yardımcı pencere; (3) küçült yerine gizle/ya da tersi; (4) mantığı webview dışına taşı (olay akışı Rust'ta, ses backend'de/ayrı küçük pencerede).
- **`ends_the_app("main")`** davranışı ayara bağlanır: "Kapatınca tepsiye küçül" (Pencere modunda varsayılan açık); gerçek çıkış tepsi menüsünde. Arka ucun yaşam döngüsü (`shutdown_backend`) buna uyar.
- **Tek örnek:** ikinci başlatma (`--open-app X`) var olan örneğe iletilir; yoksa tepsi modunda başlar, telefon bağlanınca isteği uygular.

### 7.3 Tepsi ve hızlı panel
- ✅ `TrayIconEvent` (Click/Enter/Leave…) **`rect` taşır** (tepsi ikonunun ekran konumu) → panel konumu hesaplanır; `tauri-plugin-positioner` gerekmeden de olur (isteğe bağlı) ([Tauri](https://v2.tauri.app/plugin/positioner)).
- Pencere: `decorations:false`, `skipTaskbar:true`, `alwaysOnTop:true`, `visible:false` (önceden oluşturulur, "sıcak" tutulur: ilk açılış gecikmesi ~yüz ms; bellek ~birkaç on MB ⚠️), `blur → gizle`.
- ✅ Mica/Acrylic/Tabbed efektleri Tauri çekirdeğinde (şeffaf pencere + efekt). ⚠️ Windows 11'de gölgeli çerçevesiz pencerenin köşe yuvarlama davranışı denenmeli; olmazsa CSS ile (şeffaf pencerede).
- ⚠️ Acrylic bazı Windows 11 sürümlerinde sürükleme gecikmesi yapabilir (genel bilgi) → flyout sürüklenmediği için sorun değil.

### 7.4 Windows bildirimleri

| Seçenek | Artı | Eksi |
|---|---|---|
| **`tauri-plugin-notification`** (resmî) | Basit; masaüstünde bildirim/eylem tıklamasını `onAction` ile bildirdiği belgelenmiş ✅ | Windows'ta **satır içi yanıt/düğme davranışı doğrulanmadı** ⚠️; geçmişten silme yok; kurulu olmayan (geliştirme) çalıştırmada kaynak "PowerShell" görünür ✅ |
| **`tauri-winrt-notification`** | WinRT toast sarmalayıcı; etkinleştirme geri çağrısı taşıyor (0.7) ✅ | "Eksik sarmalayıcı"; Win11 testi belirsiz; paketsiz uygulamada tıklama etkinleşmesi için kayıt gerekebilir ⚠️ |
| **`windows` crate ile doğrudan WinRT + COM etkinleştirici** | Tam kontrol: satır içi yanıt, `History.Remove`, grup/etiket | En çok iş; CLSID kaydı MSI ve taşınabilir için ayrı |

- **Kimlik (AUMID) gerekir** ✅: masaüstü uygulaması, AUMID'li bir Başlat kısayolu olmadan toast gösteremez ya da kaynak yanlış görünür. **MSI'da var** (B6); **taşınabilirde ilk açılışta** `…\Start Menu\Programs\OpenDeX.lnk` + AUMID oluşturulur ("Windows'a kaydet", kullanıcı onaylı, yönetici gerekmez).
- **Etkinleştirme:** paketsiz uygulamada düğme tıklamaları için ya **protokol etkinleştirme** (`opendex://notif?id=…&action=…` → tek örnek yönlendirmesi; COM gerekmez) ya da **COM etkinleştirici** gerekir ✅ (Microsoft). Satır içi yanıt metni protokolle taşınamaz → **COM** ister.
- 💡 **Üç aşama:** (1) resmî eklenti + tıklayınca `Aç` (protokol); (2) düğmeler (`Aç/Okundu`) + temizleme; (3) satır içi yanıt (COM) — aralarda "Yanıtla" düğmesi küçük bir yanıt penceresi açar.
- **Doğrulama listesi (Faz 0, S):** MSI'da toast kimliği; taşınabilirde (kısayolsuz) davranış; tıklama olayı uygulamaya ulaşıyor mu; düğme çalışıyor mu.

### 7.5 Windows kabuk entegrasyonu
- **Başlat kısayolları:** `.lnk` (IShellLink) + özellik: `System.AppUserModel.ID`. **Simge:** telefon uygulamasının PNG'sinden **`.ico` üretimi** (arka uçta Pillow zaten var ✅), köşede telefon rozeti 💡.
- **Pencere kimliği:** `SHGetPropertyStoreForWindow` ile pencere başına `System.AppUserModel.ID` + `RelaunchCommand` + `RelaunchDisplayNameResource` (**ikisi birlikte gerekir**) + `RelaunchIconResource`; Win7+ ✅; pencere kapanmadan önce özellikler temizlenmeli ✅. → Görev çubuğunda uygulama başına grup ve sabitleme.
- **Görev çubuğunda uygulama simgesi (Play Store örneği) — neden OpenDeX simgesi görünüyor, nasıl düzelir:** ✅ Windows pencereleri **AppUserModelID'ye göre gruplar**; aynı AUMID'li pencereler tek düğmede toplanır, **pencereye ayrı AUMID verilirse ayrı düğme olur** ve pencere düzeyi AUMID süreç düzeyindekini ezer (Microsoft örneği). Grup simgesi **`RelaunchIconResource`**'tan gelir (Microsoft "açıkça verin" diyor). Plan, her uygulama penceresi için: (1) **benzersiz AUMID** (`OpenDeX.App.<paket>`), (2) `RelaunchCommand` = `opendex.exe --open-app <paket>` + `RelaunchDisplayNameResource` (**ikisi birlikte**) + `RelaunchIconResource` = telefon uygulamasının **`.ico`** dosyası (arka uçta Pillow ile üretilir, önbelleğe alınır), (3) pencere simgesi (`setIcon`) aynı simge. **`window_icon.rs` bu pencerelerde simgeyi geri yazmamalı** (ölçek değişince ezmesin). **WM_SETICON ile AUMID simgesinin hangisinin kazandığı doğrulanmadı** ⚠️ → Faz 0 S6'da (ikisini birlikte vererek) denenir. Tauri tarafı: PNG'den simge için `tauri` kasasının **`image-png`** özelliği ✅ gerekir (derleme), `setIcon`/`setTitle`/rozet/ilerleme için capability izinleri eklenir (`core:window:allow-set-icon` vb. — kesin adlar doğrulanmalı ⚠️). **Sabitleme:** bu özellikler varken pencerenin görev çubuğu düğmesine sağ tık → *Görev çubuğuna sabitle* çalışır (Microsoft'un "birden çok sanallaştırılmış uygulama, ayrı sabitlenebilir" senaryosu); sabitli simgeye basınca `RelaunchCommand` çalışır → §5.11.
- **Rozet:** `set_overlay_icon` (Tauri ≥2.2, yalnız Windows ✅) — **grup başına**, "küçük simgeler" ayarında yok sayılır, Explorer yeniden başlayınca tekrar uygulanmalı ✅. Rozet görseli çalışma anında üretilir (sayı).
- **İlerleme:** `setProgressBar`. **Jump List:** `ICustomDestinationList` (`windows` crate).
- **Protokol:** `tauri-plugin-deep-link` (MSI kaydı + taşınabilir için çalışma anı kaydı). **Tek örnek, otomatik başlat, global kısayol:** resmî eklentiler.

### 7.6 Windows'un yapmamıza izin vermedikleri (dürüst liste)
- **Windows 11 Hızlı Ayarlar paneline kutucuk eklemek** — üçüncü taraf API'si bulunamadı ⚠️. Alternatif: tepsi + kendi paneli.
- **Widgets panosu** — Adaptive Card + paketli uygulama ✅ (MSI/taşınabilir dışı).
- **Tepsi ikonunu programla görünür sabitlemek / görev çubuğuna programla sabitlemek** — yok; kullanıcıya yönlendirme (sihirbaz).
- **Windows ayarlarında telefon uygulaması başına bildirim satırı** — AUMID başına bir satır; telefon uygulamaları OpenDeX içinde yönetilir.

### 7.7 Performans ve bellek
- Her uygulama penceresi ayrı bir WebView2 dönüşü/GPU kullanımı (B11). **Ölçüm planı (Faz 0):** 1, 3, 5 pencere × (H.264/HEVC, 30/60 fps) için bellek/GPU; gizli motor + hızlı panel maliyeti.
- **Politikalar:** arka plandaki/örtülü pencerede düşük fps veya dondurma (altyapı var), `webview_memory_level` düşük, arayüz efektleri kapalı (blur/gölge: maliyetin ana kaynağı ✅).
- **Hızlı panel sıcak mı soğuk mu?** Ölçüme göre (sıcak = hızlı ama ek bellek).

### 7.8 Güvenlik ve gizlilik
1. **Protokol kötüye kullanımı:** herhangi bir web sayfası `opendex://…` tetikleyebilir → yalnız **güvenli fiiller** (`open-app`, `show`), yıkıcı/ayar değiştiren fiil yok; telefon bağlı değilse hiçbir şey yapma; parametreler doğrulanır (paket adı deseni).
2. **Komut satırı/tek örnek IPC:** yalnızca aynı kullanıcı oturumu; yetki yükseltme yok.
3. **5555 çakışması:** otomatik bağlanma 5555'te asla sessiz değil (§1.1).
4. **Bildirim içeriği:** toast kilit ekranında görünebilir → kilitliyken bastır/içeriği gizle seçeneği; ekran paylaşımında gizle seçeneği 💡; **günlüğe metin yazılmaz** (mevcut ilke).
5. **OTP ve pano:** otomatik kopyalama açık onaylı; panodan otomatik silme; geçmişte hassas kodlar kalıcı saklanmaz.
6. **Bildirim devri (DND):** her değişiklik "telefonda değiştirdiklerimiz" kaydına; çökmede açılışta geri alma.
7. **Güncelleme denetimi ile uyum:** Windows entegrasyonu **yeni dış istek eklemez** (`SECURITY_MODEL.md` değişmez); Başlat kısayolları/protokol/otomatik başlat kullanıcı onayı ister ve geri alınabilir.
8. **Veri:** hiçbir telemetri yok (§11).

### 7.9 Test stratejisi
- **Otomatik (pytest/vitest):** mod modeli, geçiş mantığı, kural motoru (bildirim kuralları, OTP deseni — sahte metinlerle), protokol ayrıştırma ve doğrulama, APK hata sınıflayıcı, menü/durum modeli, i18n.
- **Elle (senin gözün):** her fazın kontrol listesi (§8 ekinde): tepsi görünürlüğü, flyout konumu (alt/üst/yan görev çubuğu, çok monitör, %125-200 DPI), toast kimliği (MSI/taşınabilir), sabitleme, rozet, Alt-Tab, sanal masaüstü, uyku/kilit, kopma/yeniden bağlanma.
- **Cihaz:** POCO X7 Pro (HyperOS, Android 16) birincil; Pixel/Samsung için gönüllü (Öneri 5).
- Windows arayüz otomasyonu (UIA) pahalı; bunun yerine **küçük, tekrarlanabilir elle listeler** + modelin birim testleri.

### 7.10 Dağıtım
- **Taşınabilir önce** (B7): "Windows'a kaydet" adımı (Başlat kısayolu + AUMID + protokol + isteğe bağlı otomatik başlat) tek tık ve geri alınabilir.
- **MSI:** bildirim kimliği hazır; protokol kaydı kuruluma eklenir.

### 7.11 Yeni Rust bağımlılıkları (K10)

| Bağımlılık | Ne için | Faz |
|---|---|---|
| `tauri-plugin-single-instance` | Tek örnek + argüman iletme | 1 |
| `tauri-plugin-autostart` | Windows ile başlat | 1 |
| `tauri-plugin-notification` (+ gerekirse `windows`/WinRT) | Toast | 2 |
| `tauri-plugin-deep-link` | `opendex://` | 2 |
| `tauri-plugin-global-shortcut` | Genel kısayol | 3 |
| `windows` crate (Shell/PropertiesSystem/COM) | AUMID, Jump List, `.lnk` | 4b |

Her biri derleme gerektirir; **tam derlemeyi sen istemedikçe yapmam**, işi `cargo check` + birim testleriyle ilerletir, görsel/cihaz doğrulamayı sana bırakırım.

---

## 8. Yol haritası

| Faz | İçerik | Efor | Bağımlılık | Kabul ölçütü (özet) |
|---|---|---|---|---|
| **0 — Denemeler (spike)** | 7 küçük deneme (aşağıda) + mod adı kararı + ayar altyapısı (`ui_mode`) | **M** | — | Her deneme için "olur/olmaz/koşullu" kararı; raporu güncellenir |
| **1 — Her zaman hazır** | Tepsi ikonu+durum+menü, tepsiye küçül, tek örnek+argümanlar, Windows ile başlat, bilinen cihaza güvenli otomatik bağlan, sihirbaz (mod seçimi, "Windows'a kaydet"), güncelleme menü maddesi | **L** | Faz 0 (S1,S2) | Yeniden başlatınca OpenDeX tepside; X ile kapanmaz; 5555 asla sessiz bağlanmaz |
| **2 — Windows bildirimleri** | Köprü, kimlik, `Aç/Okundu`, kurallar, kilit/sunum duyarlılığı, OTP (Faz 0 sonucuna bağlı), arama (deneysel), sonra satır içi yanıt | **L** | Faz 1; Faz 0 (S4,S5) | Telefon bildirimi ≤2 sn'de toast; tıklama doğru uygulamayı açar; telefonda silince toast silinir |
| **3 — Hızlı panel** | Flyout (cihaz, kutucuklar, medya, bildirim, uygulama araması, Devam et, fotoğraf şeridi) | **L** | Faz 1; Faz 0 (S3) | 4 görev çubuğu konumu × 2 monitör × 3 DPI'de doğru yerde; Esc/odak kaybı doğru |
| **4a — Pencere modu çekirdeği** | Uygulama pencereleri (PiP türevi), pencere başına simge/başlık, mod ayarı ve toplu geçiş, Ana Sayfa penceresi, dosya bırakma | **XL** | Faz 1; Faz 0 (S1,S6) | Başlat→uygulama penceresi; mod geçişinde akış kesilmeden pencereler yer değiştirir |
| **4b — Windows'a yapışma** | Başlat kısayolları, AUMID/sabitleme, Jump List, rozet/ilerleme, SendTo, protokol | **L** | 4a | Arama bulur; sabitlenen simge OpenDeX kapalıyken uygulamayı açar |
| **5 — Büyüteç özellikler** | Y3, Y4, Y5, Sahneler, Y9-moonshot… her biri bağımsız (karar bekliyor) | değişken | Faz 2-4 | Özellik başına §6 ölçütleri |
| **Paralel iz** | Ekran görüntüsü (4), APK bırakma (9), Android 16 testi + DeX belgesi (5), tanı+sihirbaz içeriği (2) | **S-M** her biri | — | Bağımsız çıkar |

### Faz 0 denemeleri (her biri 0,5-1 gün)

| # | Deneme | Karar etkisi |
|---|---|---|
| S1 | **Gizli motor penceresi**: 20-30 dk gizli; olay akışı/ses/zamanlayıcı; Web Lock ve 1×1 pencere çözümleri | Pencere modunun yaşam döngüsü |
| S2 | **Tepsi ikonu**: `.icon()` atayınca görünüyor mu; taşma menüsü davranışı | Faz 1 |
| S3 | **Flyout prototipi**: konum (`rect`), odak kaybı yarışı, Acrylic, köşe yuvarlama, çok monitör/DPI | Faz 3 |
| S4 | **Toast**: MSI'da kimlik, taşınabilirde kimlik, tıklama olayı, düğme | Faz 2 yaklaşımı (eklenti mi, `windows` crate mi) |
| S5 | **OTP**: Android 16'da bildirim içeriği gizleniyor mu; `content://sms` yedeği | Y2 |
| S6 | **Pencere kimliği**: PiP penceresine AUMID/Relaunch verip görev çubuğuna sabitlenebiliyor mu | Y1, Faz 4b |
| S7 | **Telefon tarafı**: `cmd notification set_dnd` ve çağrı tuşları (`KEYCODE_ENDCALL`/`CALL`) Android 16'da çalışıyor mu | Y5, Y8 (çağrı tuşları topluluk kaynaklı, resmî değil ⚠️) |

---

## 9. Onaylanan özelliklerin yerleşimi

| Özellik | Nerede | Pencere modunda | Masaüstü modunda |
|---|---|---|---|
| Sihirbaz + tanı (2) | Paralel iz → Faz 1 | İlk açılışta; mod seçimi | Aynı |
| Pano (3) | Faz 2-3 | Hızlı panelde "Pano" bölümü + Windows panosu | DeX hızlı paneli |
| Ekran görüntüsü (4) | Paralel iz | Pencere başlığı düğmesi + Jump List + kısayol | Başlık düğmesi + kısayol |
| Dosyayı pencereye bırak (6) | Faz 4a | Uygulama penceresine bırak | DeX penceresine bırak |
| Panik tuşu / gizlilik (7) | Faz 2 + genel kısayol | Tepsi + kilit duyarlılığı | Aynı |
| Kilit/uyku/sunum duyarlılığı (Y6) | Faz 2 | PC kilitlenince/uyuyunca akışlar durur, ses kısılır, bildirim içeriği gizlenir; açılınca devam | Aynı |
| APK bırak (9) | Paralel iz | Ana Sayfa/hızlı panel/pencere | Masaüstü/Dosyalar |
| Sahneler (8) | Faz 5 | Başlat kısayolu / panel düğmesi | DeX düzeni |

---

## 10. Konumlandırma

"DeX for PC bitti — OpenDeX **her telefonda, sınırsız pencere, uygulama başına ses, telefona aktar/geri al**" ✅ Phone Link'in kısıtlarına karşı (§2). Samsung'da Phone Link artık geniş görünüm ve 5 uygulama sunuyor ✅ → yalnızca "DeX'in yerine" demek yetmez; **marka kısıtı yok + sınır yok** vurgusu şart. Yerel/gizli/hesapsız ve 20 dil varlıkları.

---

## 11. Başarı ölçütleri (telemetri olmadan)

OpenDeX **hiçbir kullanım verisi toplamıyor** ve toplamamalı. Ölçüt yerine:
- **Özellik kabul ölçütleri** (her fazda, elle doğrulanır).
- **Dolaylı göstergeler:** GitHub indirme sayaçları (MSI/portable oranı), "bağlanamıyorum" sorunlarının sayısı (sihirbaz/tanı sonrası düşmeli), yıldız eğrisi, topluluk gönüllü test raporları.
- **Yerel "ilk pencereye kadar süre":** sihirbaz kendi içinde ölçer, **yalnızca kullanıcıya gösterir** (gönderilmez) — "ilk pencere 38 sn'de açıldı".
- **İsteğe bağlı** (ileride, kapalı varsayılan): kullanıcının kendi onayıyla "anonim geri bildirim kopyala" (gönderme yok; panoya kopyalar).

---

## 12. Riskler

| # | Risk | Etki | Önlem |
|---|---|---|---|
| R1 | Gizli motor penceresi kısılır/askıya alınır | Bildirim/ses kesilir | Faz 0 S1; Web Lock/1×1 pencere; mantığı Rust'a taşıma |
| R2 | Tepsi ikonu görünmüyor / taşma menüsünde | Kullanıcı OpenDeX'i bulamaz | `.icon()`; sihirbaz yönlendirmesi; S2 |
| R3 | Toast kimliği (taşınabilir) / düğme tıklaması çalışmıyor | Bildirimler yarım | AUMID kaydı; protokol etkinleştirme; kademeli aşamalar; S4 |
| R4 | N pencere = N WebView2 → bellek/GPU | Yavaşlama | Ölçüm; fps/dondurma politikaları; efektleri kapat |
| R5 | OTP bildirimleri Android 15+'te gizli | Y2 yapılamaz | S5; `content://sms` yedeği; yoksa vaat etme |
| R6 | DND'de takılı kalma (bildirim devri) | Kullanıcı çağrı kaçırır | Footprint kaydı + açılışta temizlik; çağrı/yıldızlı hariç; açık onay |
| R7 | Otomatik bağlanma ↔ 5555 güvenlik paneli | Güvenlik zayıflar | 5555 asla sessiz bağlanmaz |
| R8 | Protokol/komut satırı kötüye kullanımı | Dışarıdan tetikleme | Yalnız güvenli fiiller, doğrulama |
| R9 | Phone Link ile çift bildirim | Kullanıcı kafası karışır | Ayarlarda uyarı |
| R10 | Mod geçişinde pencere/akış kaybı | Güven kaybı | "Bir oturum, iki sunum" + kenar durum testleri |
| R11 | Başlat kısayolu kirliliği / artıkları | Dağınıklık | Seçici ekleme; "hepsini kaldır"; belge |
| R12 | **Marka:** "DeX" Samsung'un ürün adı; "DeX modu" adı ve "DeX for PC'nin devamı" konumlandırması marka itirazı doğurabilir | Hukuki/itibar | **Hukuki görüş değil:** README zaten "Samsung ile bağlantılı değil" diyor; mod adlarında nötr terimler (Pencere/Masaüstü) riski azaltır; emin değilsen uzmana danış |
| R14 | Tek geliştirici + geniş kapsam | Teslim gecikir | Fazlar bağımsız; paralel küçük işler; Faz 0 ile erken eleme |
| R15 | Çeviri yükü (yeni ~200+ anahtar × 18 dil) | Yer tutucu İngilizce | tr+en önce; `CEVIRI_MEMORY.md`; çeviri turu isteyince |

---

## 13. Yapmayacaklarımız

- Windows 11 Hızlı Ayarlar'a girmeyi **vaat etmek** (API yok).
- PC mikrofonunu telefona enjekte etmek, çekirdek sürücüsü yazmak.
- Bulut, hesap, telemetri, çökme raporu.
- Arama sesini PC'ye almak (mevcut yakalama yolundan geçmiyor).
- İzinsiz Windows'a yayılmak (otomatik başlat, Başlat kısayolu, protokol hep onaylı).

---

## 14. Senin vereceğin kararlar

| # | Soru | Önerim |
|---|---|---|
| **K1** | Mod adları? | 💡 **Pencere modu / Masaüstü modu** (marka riski yok). "DeX modu" istersen R12'yi göz önüne al. |
| **K2** | Yeni kullanıcı varsayılanı? | 💡 Pencere modu; **mevcut kullanıcı Masaüstü modunda kalır** (sürpriz yok) |
| **K3** | Windows ile başlat? | Sihirbazda **sor**, varsayılan "Evet" işaretli, açık metinle |
| **K4** | Otomatik bağlan kapsamı? | USB + şifreli kablosuz; **5555 asla sessiz** |
| **K5** | Windows bildirimleri varsayılan? | Sihirbazda sor, açık |
| **K6** | Bildirim içeriği varsayılanı? | Göster; "kilitliyken/ekran paylaşırken gizle" seçeneği açık |
| **K7** | Taşınabilir için "Windows'a kaydet" (kısayol+AUMID+protokol) | Evet, tek tık, geri alınabilir |
| **K8** | Pencere X davranışı | Mevcut: telefonda park et |
| **K9** | Hızlı panel tetikleyici | Sol tık = panel, çift tık = Ana Sayfa, sağ tık = menü; genel kısayol ayarlanabilir |
| **K10** | Yeni Rust bağımlılıkları (§7.11) | Kabul; `cargo check` ile ilerlerim, tam derlemeyi sen istersen |
| **K11** | Yaratıcı öneriler (§6) hangileri? | ✅ **Y6 onaylandı** (2026-12-05). Y7, Y10 zaten var; Y11-Y14 reddedildi → çıkarıldı. Kalanlar (Y1-Y5, Y8, Y9) için önerim: Y1, Y3, Y4 kesin; Y2 (S5 sonucuna göre); Y5/Y8 deneysel; Y9-moonshot sonra |
| **K13** | Konumlandırma: "DeX'in devamı" mı, "her telefonda sınırsız pencere" mi? | İkincisi ana mesaj; birincisi arama kelimesi olarak yan mesaj (R12'ye dikkat) |
| **K14** | Bağlanmayı bekleyen uygulama sınırı ve açılış kuyruğu | Bekleyen **≤ 3**, aynı anda başlatılan **≤ 2** (ısıya göre 1); ikisi de ayarlanır (§5.11) |
| **K15** | DeX masaüstünde X ne yapsın? | **Pencere moduna dön** (tamamen kapatma); ilk seferde sor + "hatırla"; tam çıkış tepsi menüsünde (§5.12) |
| **K16** | Ses sürgüsü: balon mu, satır içi genişleme mi? | **Balon** (yerleşim kaymaz) |
| **K17** | Flyout'un varsayılan blokları | Durum · simge şeridi · uygulamalar · (çalıyorsa) medya; hızlı DeX ayarları katlı; bildirim listesi kapalı (§5.5) |

---

## 15. Sonraki adım

1. Kalan kararları yanıtla (özellikle K1, K10 ve K11'de kalan Y1-Y5, Y8, Y9); §3'teki terimlerden **aklındakini yaz**.
2. **Faz 0'ı başlat:** 7 deneme, her biri ürüne dokunmadan; sonuçlarla bu raporu güncelle ("olur/olmaz/koşullu").
3. Paralel iz: ekran görüntüsü + APK bırakma (bağımsız, küçük).
4. Her adımda: testler yeşil → CHANGELOG → belgeler → `CEVIRI_MEMORY.md`; **commit yalnız sen isteyince**, `opendex-tools.jar` hariç.

---

## 16. Kaynaklar

Bu oturumda okunanlar (doğrulananlar ✅ olarak işaretlendi):

- Phone Link / Link to Windows: [Uygulamalar kurulumu](https://support.microsoft.com/en-us/help/4577325) · [Samsung — Link to Windows](https://www.samsung.com/us/support/answer/ANS10001340/) · [Dosya sürükle-bırak](https://support.microsoft.com/en-gb/windows/apps/phonelink/file-drag-drop-in-link-to-windows-pre-installed) · [Geniş görünüm (Windows Latest)](https://www.windowslatest.com/2026/01/07/windows-11s-almost-full-screen-android-apps-mirroring-now-available-for-everyone-via-phone-link-app-with-supported-phones)
- Android 16 masaüstü modu: [Android Developers](https://developer.android.com/blog/posts/android-devices-extend-seamlessly-to-connected-displays)
- Chrome OS Phone Hub: [Google Destek](https://support.google.com/chromebook/answer/10480029)
- Seamless/Coherence: [Parallels](https://kb.parallels.com/en/4670)
- Tauri tepsi/konumlandırma: [positioner](https://v2.tauri.app/plugin/positioner) (ve yerel kaynak: `TrayIconEvent` `rect`, `WindowEffect`, `background_throttling` belgesi)
- Bildirimler: [Microsoft — AppUserModelID ile toast](https://msdn.microsoft.com/en-US/library/hh802762) · [Paketsiz uygulamalardan toast](https://learn.microsoft.com/en-us/windows/apps/design/shell/tiles-and-notifications/send-local-toast-other-apps) · [tauri-winrt-notification](https://docs.rs/crate/tauri-winrt-notification/0.7.1/source/src/lib.rs)
- Görev çubuğu: [RelaunchCommand](https://learn.microsoft.com/en-US/windows/win32/properties/props-system-appusermodel-relaunchcommand) · [SHGetPropertyStoreForWindow](https://learn.microsoft.com/windows/win32/api/shellapi/nf-shellapi-shgetpropertystoreforwindow) · [SetOverlayIcon](https://msdn.microsoft.com/en-us/library/dd391696%28VS.85%29.aspx)
- Fluent: [Geometri](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/geometry) · [Malzemeler](https://learn.microsoft.com/windows/apps/design/signature-experiences/materials) · [Widgets](https://learn.microsoft.com/windows/apps/design/widgets)
- Android 15/16 OTP gizleme: [Android Authority](https://androidauthority.com/android-15-sensitive-notifications-3416414) · [KDE Connect hata kaydı](https://bugs.kde.org/show_bug.cgi?id=495146) · Chrome çapraz cihaz kod: [Chrome](https://developer.chrome.com/docs/identity/cross-device-webotp)
- DND komutu: [Mudita forumu](https://forum.mudita.com/t/how-to-do-not-disturb-with-adb/14815) (AOSP kaydıyla birlikte; Android 16'da doğrulanmadı)
- APK kurulum hataları: [APKMirror](https://www.apkmirror.com/?p=11711426) · [Bayton](https://bayton.org/android/android-14-minimum-sdk/)
- Cloud Files API: [Microsoft](https://learn.microsoft.com/windows/win32/cfapi/build-a-cloud-file-sync-engine)
- Sunum/tam ekran durumu: [SHQueryUserNotificationState](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/ne-shellapi-query_user_notification_state)
- Repodan: `src-tauri/src/{main,tray,window_icon,webview_memory}.rs`, `src-tauri/tauri.conf.json`, WiX `main.wxs`, `window/titlebar/useOsWindowController.js`, `window/PipApp.jsx`, `window/pip/*`, `backend/app/schemas/notifications.py`, `docs/research/WEBVIEW2_MEMORY.md`, `docs/DEVICE_COMPATIBILITY.md`, GitHub Releases API (`download_count`).

**Doğrulanamayanlar (⚠️) ve dayandığı kaynak türü:** toast satır içi yanıtın Windows'ta davranışı, gizli WebView2'nin gerçek kısılma süresi, `cmd notification set_dnd` ve çağrı tuşlarının Android 16'da davranışı, telefon kabuğunun `content://sms` okuyabilmesi, pencere başına AUMID ile sabitleme, KDE Connect/macOS ayrıntıları (genel bilgi). Bunlar Faz 0 denemeleriyle ölçülür.
