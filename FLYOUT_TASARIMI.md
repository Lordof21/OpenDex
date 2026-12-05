# OpenDeX hızlı paneli (flyout) — sıfırdan tasarım

> **Durum:** tasarım şartnamesi, **kod yazılmadı** · 2026-12-05 · Okuyucu: proje sahibi (karar verecek) ve paneli yazacak frontend geliştiricisi.
> **Yerine geçtiği:** `WINDOWS_ENTEGRASYON_RAPORU.md` §5.5 "sakin panel" (tek uzun sütun) ve `NANO_BANANA_PROMPTLARI.md` istem 1, 3, 4, 5. Geri kalan rapor (tepsi ikonu, bildirimler, görev çubuğu, Faz 0 denemeleri) geçerli.
> **İşaretler:** 💡 benim önerim · ⚠️ önce denenmeli · ✅ kodda doğrulandı.

---

## 0. Özet — beş cümlede

1. Panel **üç sekmeye** bölünür: **Uygulamalar · Telefon · Pencere**. Sekmeler DeX Ayarları'ndaki sekmelerle aynı aileden (simge + yazı, altta kayan çizgi) ✅ `frontend/src/taskbar/DexSettings.jsx:892`.
2. Panelin **boyutu sabittir** (376 × 560). Sekme değişince panel zıplamaz, üst kenarı oynamaz. Her sekme kendi içinde kayar.
3. Her sekmenin **tek bir işi** var: *Uygulamalar* = bir şey aç, *Telefon* = telefonun durumu ve anahtarları, *Pencere* = odaktaki pencereyi yönet.
4. **Başlık ve alt şerit her sekmede aynı kalır.** Başlıkta hangi telefona nasıl bağlı olduğun, altta **Pencere modu | Masaüstü modu** anahtarı durur. Tek birincil eylem budur.
5. **Telefon bağlı değilken sekmeler kaybolur.** Bağlı değilken yapılacak tek iş bağlanmak, panel de yalnızca bunu gösterir.

---

## 1. Tasarım ilkeleri

| # | İlke | Pratikte |
|---|---|---|
| 1 | **Bakınca 1 saniyede okunur** | Her sekmenin en üstünde o sekmenin "cevabı" durur: Uygulamalar'da arama kutusu, Telefon'da pil/bağlantı kartı, Pencere'de "hangi pencere" kartı. |
| 2 | **Boşsa yer kaplamaz** | "Açık", "Şimdi çalıyor" gibi bölümler yalnızca içerik varsa görünür. Boş başlık, "henüz bir şey yok" kutuları yok. |
| 3 | **Yerleşim kaymaz** | Sabit panel boyutu, sabit satır yükseklikleri. Ses balonu üstte katman olarak açılır, sekmeler arası geçişte yükseklik değişmez. |
| 4 | **Windows'a ait hisseder, OpenDeX'e ait görünür** | Windows 11 açılır panel kuralları (8 px köşe, kenar çizgisi, gölge, tepsi ikonunun üstünde belirme). Renk, yazı ve "açık = siyah dolu yuvarlak" dili OpenDeX'ten. |
| 5 | **Tek birincil eylem** | Yalnızca alt şeritteki mod anahtarı güçlü görünür. Geri kalan her şey sakin ve ikincil. |
| 6 | **Klavyeyle tamamen kullanılır** | Panel açılır açılmaz yazmaya başlayınca uygulama aranır. Ctrl+1/2/3 sekme değiştirir, Esc kapatır. |
| 7 | **Yalnızca `transform` ve `opacity` canlandırılır** | Proje kuralı. 120–200 ms; "azaltılmış hareket" açıksa yalnız solma. |

---

## 2. İskelet ve ölçüler

```
 376 px
┌────────────────────────────────────────┐ ─┐
│ BAŞLIK              (56)               │  │  her sekmede aynı
├────────────────────────────────────────┤  │
│ SEKMELER            (40)               │  │  bağlı değilken gizli
├────────────────────────────────────────┤  │
│                                        │  │
│ GÖVDE               (412, kendi kayar) │  │ 560 px sabit
│                                        │  │
├────────────────────────────────────────┤  │
│ ALT ŞERİT           (52)               │  │  her sekmede aynı
└────────────────────────────────────────┘ ─┘
          ↕ 12 px boşluk
══════════ Windows görev çubuğu ═══════════ [^ 📶 🔊 🔋 ▣ 14:32]
                                                       ▲ OpenDeX tepsi ikonu
```

- **Konum:** tepsi ikonunun tıklama olayındaki dikdörtgenden ✅ (Tauri `TrayIconEvent.rect`). Sağ kenar ikonun sağıyla hizalanır, çalışma alanına sıkıştırılır. Görev çubuğu üstte/solda/sağdaysa panel karşı yöne açılır. Çok monitörde ikonun olduğu monitörde, o monitörün DPI'ıyla açılır.
- **Kısa ekranlar:** çalışma alanı 600 px'ten kısaysa yükseklik `çalışma alanı − 24` olur, yalnızca gövde kısalır.
- **İç boşluklar:** yatay 16 px; bölümler arası 16 px; bölüm başlığından içeriğe 8 px. 4 px ızgara.

---

## 3. Başlık (her sekmede)

```
┌────────────────────────────────────────┐
│ ┌──┐ POCO X7 Pro                    ⋯  │
│ │📱│ ● USB · şifreli · %74             │
│ └──┘                                   │
└────────────────────────────────────────┘
```

- **Sol:** 32 px yuvarlatılmış kare içinde telefon simgesi, köşesinde durum noktası: yeşil = bağlı, amber = sorunlu ya da yavaş, gri = bağlı değil.
- **Ad:** 13 px / 600. **Alt satır:** 11 px ikincil renk, `bağlantı · güvenlik · pil`. Örnekler: `USB · şifreli · %74`, `Wi-Fi · şifreli · %74`.
- **5555 açık uyarısı** (mevcut 5555 güvenlik akışıyla aynı kural): alt satır amber olur, `Kablosuz · 5555 açık`, sağında küçük **"Kapat"** düğmesi. Uyarı gizlenmez, ama sekmeleri de örtmez.
- **Birden fazla kayıtlı telefon:** ad tıklanabilir olur (`POCO X7 Pro ▾`), telefon değiştirme menüsünü açar. Tek telefon varsa ok işareti görünmez.
- **Sağ: `⋯` menüsü.** Tüm ayarlar · Güncellemeler (yeni sürüm varsa menü düğmesinde nokta) · Sorun bildir · Bağlantıyı kes · *ayraç* · **OpenDeX'ten çık**.
  Dosyalar, bildirimler ve güncellemeler artık ayrı bir alt şerit istemiyor, eski taslaktaki "alt şerit" bu yüzden kalktı.

---

## 4. Sekme çubuğu

```
┌────────────────────────────────────────┐
│   ▦ Uygulamalar    📱 Telefon•  [C] Chrome │
│   ━━━━━━━━━━━                          │
└────────────────────────────────────────┘
```

- **Üç eşit sütun**, 40 px yükseklik, simge 16 px + yazı 11 px / 600. Seçili sekmenin yazısı ana renkte, diğerleri ikincil renkte. Altta 2 px'lik, uçları yuvarlak, yaylı hareketle kayan çizgi. DeX Ayarları ile aynı bileşen (§13'te ortak bileşene çıkarılıyor).
- **Pencere sekmesinin adı ve simgesi canlıdır:** odaktaki uygulamanın simgesi (16 px) ve adı görünür (`Chrome`). Açık pencere yoksa genel pencere simgesi ve `Pencere` yazar. Böylece sekmeye bakan kişi, o sekmeyi açmadan neyi yöneteceğini görür.
- **Telefon sekmesinde rozet:** pil %15'in altında, ısı yüksek ya da bağlantı zayıfsa yazının yanında 6 px amber nokta çıkar. Başka hiçbir sekme rozet taşımaz.
- **Hangi sekmeyle açılır** (Revizyon 2026-12-05, kullanıcı kararı): **her zaman Telefon**, panelin ana sayfası. Sekme sırası da buna göre **Telefon · Uygulamalar · Pencere**. Tek istisna: genel kısayolla açılınca *Uygulamalar* (arama odakta). Panel açıkken bir harf yazmak yine aramayı başlatır.
- **Klavye:** ←/→ sekme çubuğunda gezer, Ctrl+1/2/3 doğrudan atlar, Ctrl+Tab sıradakine geçer.

---

## 5. Uygulamalar sekmesi — "bir şey aç"

```
┌────────────────────────────────────────┐
│ ┌────────────────────────────────────┐ │
│ │ 🔍 Uygulama ara…                   │ │  yapışkan, kaydırınca üstte kalır
│ └────────────────────────────────────┘ │
│                                        │
│ AÇIK · 3                               │  yalnızca açık uygulama varsa
│ ┌──────┐ ┌──────┐ ┌──────┐             │
│ │ ♫ ▶  │ │  C   │ │ WA 📱│             │  52 px kutucuk, simge + küçük rozet
│ │YT Mu…│ │Chrome│ │WhatsA│             │
│ └──────┘ └──────┘ └──────┘             │
│                                        │
│ SABİTLENMİŞ                            │
│ [YT] [WA] [IG] [Mağaza] [Chrome]       │  5 sütun, en çok 2 satır
│ [Harita] [Kamera] [Notlar] [Takvim]    │
│                                        │
│ TÜM UYGULAMALAR                        │
│ A  Ayarlar                             │  36 px satır, harf başlıkları
│    Authenticator                       │
│ B  BiP                                 │
│ C  Chrome                ⧉  📱  📌     │  ← üstüne gelince eylemler
│    …                                   │
└────────────────────────────────────────┘
```

**Açık.** Telefonda bekleyen ya da pencerede açık uygulamalar. Rozetler simgenin sağ alt köşesinde durur: `▶` ses çalıyor, `📱` telefonda bekliyor (pencere yok). **Tıklama:** pencere açıksa öne getirir, değilse pencere olarak açar. **Sağ tık:** Telefona aktar / PC'ye geri al · Kapat. Hiç açık uygulama yoksa bölüm başlığıyla birlikte görünmez.

**Sabitlenmiş.** 5 sütunlu ızgara, simge 32 px, ad 11 px tek satır (uzunsa "…"). En çok 10 uygulama sabitlenebilir. Sürükleyerek sıralanır. Hiç sabitlenmiş uygulama yoksa yerinde **en sık kullanılan 5 uygulama** "SIK KULLANILAN" başlığıyla görünür; başlatıcının sıklık hesabı zaten var ✅ (`taskbar/launcher/launcherModel.js`).

**Tüm uygulamalar.** A–Z liste. Harf başlıkları kaydırırken yapışkan kalır. 150'den fazla uygulama olabileceği için liste sanal kaydırmalı (virtualized) yazılır.
Satırın üstüne gelince sağda üç küçük düğme çıkar: **⧉ Pencerede aç** (bu varsayılan, satıra tıklamak da bunu yapar) · **📱 Telefonda aç** · **📌 Sabitle**. Sağ tık menüsünde ek olarak **"Başlat'a / görev çubuğuna ekle"** bulunur (rapor §5.7).

**Arama hâli.**

```
│ ┌────────────────────────────────────┐ │
│ │ 🔍 wh                          ✕   │ │
│ └────────────────────────────────────┘ │
│ ┌────────────────────────────────────┐ │
│ │ WA  WhatsApp                  ↵    │ │  ilk sonuç seçili
│ └────────────────────────────────────┘ │
│     WhatsApp Business                  │
│     Weather                            │
```

- Yazmaya başlayınca "Açık" ve "Sabitlenmiş" bölümleri gizlenir, yalnızca sonuçlar görünür. Eşleşen harfler kalın yazılır.
- **↵** pencerede açar, **Shift+↵** telefonda açar, **↑/↓** sonuçlar arasında gezer, **Esc** önce aramayı temizler, ikinci Esc paneli kapatır.
- Sonuç yoksa: "‘xyz’ telefonunda bulunamadı" ve altında **"Play Store'da ara"** bağlantısı (Play Store'u pencerede, arama sayfasıyla açar).

**Dosya bırakma** (onaylanan özellik 6 ve 9): panele dosya sürüklenince gövdenin üstünü bir katman örter:
- `.apk` dosyaysa **"Telefona kur"** yazar. Akış rapor §1.4'teki gibidir: önce kurmayı dener, olmazsa dosyayı gönderir ve telefondaki yolunu gösterir.
- Başka bir dosyaysa **"Telefona gönder"** yazar.

---

> **Revizyon 2026-12-05 (araştırma + kullanıcı onayı):** Windows 11 Başlat, iOS Uygulama Arşivi, Pixel Launcher, Raycast ve macOS Tahoe incelendi.
> - **Harf başlıkları kalktı** (37 uygulamaya 20 başlık düşüyordu) → kenarda **A–Z harf rayı** (Türkçe alfabe; boş harf soluk; üzerine gel/sürükle → büyük harf balonu; tık/sürükle atlar).
> - **Önerilen** satırı (Pixel): frecency'den 5 uygulama; açık olanlar ve sabitlenenler tekrar etmez; sağ tık → "Önerilerde gösterme".
> - **Kategori / Izgara / Liste** (Windows; seçim hatırlanır, varsayılan Kategori). Kategoriler Android'in kendi `ApplicationInfo.category` değeri; 3'ten az uygulamalı kategori "Diğer"e düşer; grupta en çok kullanılan başta; sağ tık → "Kategoriyi değiştir…" (macOS'a gelen şikâyet). Kategori görünümünde kenarda kategori rayı.
> - **Arama** frecency ile sıralar ve **baş harf** bulur ("hm" → Hesap Makinesi, "ytm" → YT Music), eşleşen harfler kalın.
> - **Erişilebilirlik:** simgeler `aria-hidden`; "Açık / Telefonda" durumu satırın erişilebilir adında.

## 6. Telefon sekmesi — "telefonum nasıl"

```
┌────────────────────────────────────────┐
│ ┌────────────────────────────────────┐ │
│ │ %74            Şarj oluyor ⚡       │ │  durum kartı
│ │ ▰▰▰▰▰▰▰▱▱▱                         │ │
│ │ 36 °C · Yük düşük · USB 3 · 4 ms   │ │
│ └────────────────────────────────────┘ │
│                                        │
│  (📶)  (ᛒ)   (⇅)   (🔊)                │  4 × 2 yuvarlak anahtar, 44 px
│  (☾)   (🔦)  (▭)   (☀)                 │  yazı yok
│  Wi-Fi · Ev_Ağı_5G · güçlü             │  ← canlı durum satırı
│                                        │
│ ŞİMDİ ÇALIYOR                          │  yalnızca bir şey çalarken
│ ┌────────────────────────────────────┐ │
│ │ [▒] Yağmur Sonrası      ⏮  ⏸  ⏭   │ │
│ │     Deniz Aksoy                    │ │
│ └────────────────────────────────────┘ │
│                                        │
│ KISAYOLLAR                             │
│ [📁 Dosyalar] [📋 Pano] [▯ Telefon ekranı] │
└────────────────────────────────────────┘
```

**Durum kartı.** Büyük sayı (`%74`, 22 px, tablo rakamları) ve ince, 10 parçalı pil çubuğu. Pil %20'nin altında amber, %10'un altında kırmızı. Sağda şarj durumu.
Alt satırda: ısı · telefon yükü (mevcut *Telefon Yükü* ölçümünden ✅: Düşük / Orta / Yüksek) · bağlantı türü · gecikme.
Karta tıklayınca mevcut ayrıntılı pil/yük görünümü panel içinde, "‹ Geri" okuyla açılır.

**Anahtarlar** (önceki kararın korunmuş hâli: **yalnızca simge**). 4 sütun × 2 satır, 44 px yuvarlaklar:
Wi-Fi · Bluetooth · Mobil veri · **Ses** · Sessiz · Fener · Telefon ekranını kapat · Ekranı uyanık tut.
- **Açık** = siyah dolu yuvarlak, beyaz simge. **Kapalı** = açık kum rengi yuvarlak, çizgi simge. **Kullanılamıyor** = %40 saydamlık; ipucunda nedeni yazar.
- **Canlı durum satırı** 💡: sekiz anahtarın altına yazı koymak yerine tek bir satır var. Fare hangi anahtarın üstündeyse (ya da en son hangisi değiştiyse) onun adını ve durumunu yazar: `Bluetooth · Galaxy Buds bağlı`, `Sessiz · kapalı`. Simgeler sade kalır, ama hiçbir şey açıklamasız kalmaz.
- **Tık** aç/kapat. **Sağ tık** ya da simgedeki küçük `›` ayrıntıyı açar (Wi-Fi ağları, Bluetooth cihazları), panel içinde "‹ Geri" okuyla.
- **Ses:** üstüne gelince (120 ms gecikmeyle) simgenin üstünde **balon sürgü** açılır. Balon yerleşimi itmez, katman olarak üstte durur. Fare tekerleği ±5 değiştirir, tıklama sessize alır. Balonun ucundaki `⋯` mikseri ve ses çıkışını (PC / Telefon / İkisi) açar. İmleç simgeden balona geçerken balon kapanmaz ("hover köprüsü").

**Şimdi çalıyor.** Yalnızca telefonda medya oturumu varsa görünür. Kapak 40 px; parça adı 12 px / 600, sanatçı 11 px; ⏮ ⏸ ⏭. Karta tıklamak çalan uygulamayı pencerede açar.

**Kısayollar.** En çok üç tane, yazılı ve hafif çerçeveli düğmeler:
- **Dosyalar:** OpenDeX Dosyalar penceresi.
- **Pano:** onaylanan özellik 3; geçmiş ve "şimdi gönder".
- **Telefon ekranı:** telefonun kendi ekranı küçük bir pencerede, Phone Link'teki ekran yansıtma gibi.

---

## 6.1 Medya — DeX Medya Merkezi'nin ("Afiş") flyout'a taşınması (plan, 2026-12-05)

**Sorun.** Flyout'taki "Şimdi çalıyor" tek bir oturum gösteriyor. DeX Medya Merkezi ise telefondaki **bütün** oturumları yönetiyor: sahne + diğer akışlar, konum çubuğu, ±10 sn, ses yolu (Telefon / DeX / İkisi), uygulamayı aç, tümünü duraklat, kapaktan vurgu rengi ve klavye kısayolları. Flyout'un ondan geri kalmaması gerekiyor, ama Telefon sekmesi kaymamalı.

**Karar: iki katman.** Telefon sekmesinde kart **özet ve en sık eylem** olarak kalır. Tam medya merkezi kartın açtığı **panel içi "Medya" görünümüdür** (Wi-Fi ayrıntısı gibi, "‹ Geri" ile döner). Telefon sekmesinin bütçesi (76 px) değişmez.

| Katman | İçerik | Neden |
|---|---|---|
| **Kart** (Telefon sekmesi, 56 px + başlık) | Kapak 40 px (çalarken ekolayzer) · ad · "sanatçı · uygulama" · önceki / oynat / sonraki · kartın alt kenarında 2 px canlı ilerleme çizgisi · başlık satırının sağında **diğer oturumlar** (üst üste 16 px kapaklar + "+2") | En sık iş (duraklat, geç) bir tıkta; kaç şey çaldığı ilk bakışta görünür |
| **Medya görünümü** (karta ya da "+2"ye tıkla) | **Sahne:** 96 px kapak (vurgu ışıması) · durum satırı · Instrument Serif ad (uzunluğa göre 3 boy) · sanatçı — albüm · uygulama rozeti ↗ · ses yolu rozeti. **Konum çubuğu** iki yanında süreler, bırakınca uygulanır. **Denetim:** ⟲10 · önceki · oynat · sonraki · 10⟳ (36·40·52·40·36). **Diğer akışlar · N:** 48 px satırlar, satıra tıkla = sahneye al, halkalı düğme = yalnız o oturumu oynat/duraklat. Başlıkta **"Tümünü duraklat"** (≥2 çalıyorsa) | DeX Medya Merkezi ile özellik eşitliği; kaydırmasız (413 px'e sığar), uzun liste kendi içinde kayar |
| **Ses yolu rozeti** | Tık = Telefon ⇄ Bilgisayar; sağ tık = Telefonda / Bilgisayarda / İkisinde. Uygulamanın penceresi varsa Pencere sekmesindeki "Ses" ile aynı değer | DeX'teki RouteChip ile aynı davranış, flyout diline çevrilmiş ("DeX" yerine "Bilgisayar") |
| **Vurgu rengi** | Kapaktan gelir; konum çubuğu, oynat düğmesi, ekolayzer ve halka bu renkte | DeX'teki `--media-ink` ile aynı yaklaşım |
| **Klavye** (Medya görünümünde) | K / Boşluk oynat-duraklat · J / L ∓10 sn · N / P sonraki/önceki · Esc geri | DeX ile aynı alışkanlık; yaz-ara bu görünümde devre dışı |
| **Boş hâl** | Çalan oturum yoksa kart gizli; Medya görünümü "Telefonda çalan bir şey yok" der | Boş blok yer kaplamaz (ilke 2) |

**Revizyon (kullanıcı kararı, aynı gün): tasarım DeX'in BİREBİR aynısı.** Kart = DeX görev çubuğu kartı (MediaWidget), görünüm = DeX Medya Merkezi (PosterArt, TrackHeadline, Scrubber, Transport, SessionSheet, EmptyStage; aynı CSS ve hareket sabitleri). Flyout'a özgü olan yalnız ölçüler: kapak tek esnek öğe (120–240 px) → kaydırmasız; denetim 32·40·52·40·32; başlık 28/24/20; diğer akışlar 1,5 satır; görünüm sekme gövdesini kenardan kenara doldurur ve geri rozeti kapağın üstündedir.

**Ürüne taşırken:** veri `systemStore` medya oturumlarından gelir (DeX Medya Merkezi'nin kullandığı aynı kaynak). `mediaCenterModel.js` (titleScale, skipPercent, shortcutFor, glif yolları) ve `ui/media/Scrubber` doğrudan yeniden kullanılır. Flyout'a özgü olanlar yalnızca yerleşim ve "Bilgisayar" adlandırması.

## 7. Pencere sekmesi — "odaktaki pencereyi yönet"

> **Revizyon 2026-12-05 (kullanıcı kararı): Hızlı DeX'in BÜTÜN ayarları buraya, uygulama bazında geldi.** Hedef kartının altında yapışkan bir alt menü var: **Kontrol · Yoğunluk · Görüntü** (yalnız bu uygulama, uygulamaya kaydedilir) **| Genel** (tüm uygulamalar; yeni pencereler ve «Genele uy» diyenler). Altında her zaman kapsamı söyleyen tek satır.
> - **Kontrol:** aşağıdaki konum / ses / üstte tut / eylemler + Yoğunluk ve Görüntü özet satırları (tıklayınca o bölüme gider).
> - **Yoğunluk** (Hızlı DeX › Bu pencere › Yoğunluk'un tamamı): canlı gösterge (Etkin DPI · En küçük genişlik · Kip), Özel DPI (180/200/220/240/340 + Oto'lu hassas kaydırıcı; Oto'ya sağ tık → Yakın / Orta / Geniş, her birinin bu pencerede üreteceği dp yazılı), Target DP (600/720/840/960 + kaydırıcı; Target'tan Oto'ya geçince o anki DPI korunur), Telefon ölçeği, Flex DP kilidi (Genele uy / Kilitli / Serbest). «Gerçek Çözünürlük» kapalıysa bölüm soluk görünür ve nedenini söyler.
> - **Görüntü** (Bu pencere › Pencere'nin tamamı): Çözünürlük stratejisi (Genele uy + 7 kip + Özel boyut: kayıtlı boyutlar, G×Y ekle ve uygula, sınır uyarısı), Görüntü sığdırma (Genele uy + 5), Başlık çubuğu (Genele uy / Sabit / Hover), Telefona aktarırken ön-iniş (Genele uy / Otomatik / Açık / Kapalı). Telefon ekranı penceresinde kilitli olanlar nedenini söyler.
> - **Genel** (Tüm pencereler › Genel + Akış + Sistem'in tamamı): tema, Gerçek Çözünürlük, Sürükleyici başlık, Telefon ekranını kapat, Varsayılan Flex DP kilidi, varsayılan çözünürlük ve sığdırma; akış göstergesi + bit hızı / FPS / kodek; telefon ayarları özeti, aktarma kipi, genel ön-iniş, "uygulama telefonda kapatılınca", pencereleme davranışı, çoklu uygulama sesi, Tüm ayarları aç.
> - Hedef kartının durum satırı canlıdır (`Bilgisayarda · 1280×800 · 206 DPI · 60 FPS`); bir ayar değişince hemen güncellenir.

```
┌────────────────────────────────────────┐
│ ┌────────────────────────────────────┐ │
│ │ [C] Chrome                      ▾  │ │  hedef kartı + pencere seçici
│ │     Bilgisayarda · 1280×800 · 60 FPS│ │
│ └────────────────────────────────────┘ │
│                                        │
│ KONUM                                  │
│ ┌─────────────────┬──────────────────┐ │
│ │ 🖥 Bilgisayarda ●│ 📱 Telefonda     │ │  bölmeli düğme
│ └─────────────────┴──────────────────┘ │
│                                        │
│ SES                                    │
│ ┌──────────┬───────────┬─────────────┐ │
│ │ PC ●     │ Telefon   │ İkisi       │ │
│ └──────────┴───────────┴─────────────┘ │
│ 🔈 ──────────●──────────────  62 %     │
│                                        │
│ PENCERE                                │
│ Üstte tut                      [ ○  ]  │
│ Görüntü    Dinamik · 200 DPI        ›  │
│                                        │
│ [📷 Ekran görüntüsü]  [ Pencereyi kapat ]│
└────────────────────────────────────────┘
```

**Hangi pencere?** Panel açılınca Windows odağı panele geçer. Bu yüzden hedef, **panel açılmadan hemen önce odakta olan OpenDeX penceresidir** (ana uygulama son odaklanan pencereyi kaydeder; §13). Hedef kartındaki `▾` diğer açık pencereleri listeler, oradan hedef değiştirilir. Masaüstü modunda hedef, masaüstündeki odaklı penceredir; denetimler aynıdır.

**Hedef kartı.** Simge 32 px, ad 13 px / 600, durum satırı: `Bilgisayarda · 1280×800 · 60 FPS` ya da `Telefonda · arka planda`.

**Konum.** İki parçalı düğme: **Bilgisayarda | Telefonda**. Simgeleri bu hafta eklenen özel simgeler ✅ (`ui/icons/WindowIcons.jsx`: `PcReturnIcon`). Seçmek, uygulamayı telefona aktarmak ya da PC'ye geri almak demektir; aktarma sürerken düğme kısa bir ilerleme çizgisi gösterir.

**Ses.** Üç parçalı düğme: **PC | Telefon | İkisi** (mevcut ses yönlendirmesi ✅ `ui/audioRouting.jsx`). Altında uygulamanın kendi ses sürgüsü (mevcut `AppMixerRow` ✅). Uygulama ses çalmıyorsa sürgü soluk görünür, yanında "sessiz" yazar.

**Pencere.**
- **Üstte tut:** PiP'in mevcut sabitleme özelliği ✅.
- **Görüntü:** tek satırlık özet. Tıklayınca DeX Ayarları'nı **bu pencere için Yoğunluk sekmesinde** açar. Yeni ayar yazılmıyor; eski taslaktaki "Hızlı DeX ayarları" bölümü artık burası.

**Alt eylemler.**
- **Ekran görüntüsü:** onaylanan özellik 4. Panoya kopyalar ve "Resimler'e kaydedildi" bildirimi gösterir.
- **Pencereyi kapat:** uygulama telefonda bekler (mevcut `CLOSE_KEEPS_APP` ✅).

**Açık pencere yok hâli.**

```
│                                        │
│            ▢  (48 px, soluk)           │
│        Açık pencere yok                │
│  Bir uygulama açınca burada yönetirsin │
│        [ Uygulamalara git ]            │
```

**Pencere bu sırada kapanırsa:** hedef sıradaki açık pencereye geçer. Hiç pencere kalmamışsa yukarıdaki boş hâle geçilir; panel kapanmaz.

---

## 8. Alt şerit — mod anahtarı (her sekmede)

> **Revizyon 2026-12-05 (kullanıcı kararı): alt şerit KALDIRILDI.** Panel zaten "pencere" deneyiminin kendisi; ona ayrıca "Pencere modu" demek gereksizdi ve şerit alt başlık gibi duruyordu. Yerine **başlığın sağında, ⋯'nin solunda tek dolgulu düğme: "DeX'e geç"** (panelin tek birincil eylemi). DeX açıkken sakin çerçeveli **"DeX'ten çık"**; bağlı değilken gizli. Kısayol **Ctrl+D**; ipucu ne olacağını söyler. Gövde 52 px kazandı (Telefon sekmesi 461 px). Aşağıdaki metin tarihçedir.

```
┌────────────────────────────────────────┐
│ ┌──────────────────┬─────────────────┐ │
│ │ ▢ Pencere modu ● │ ▦ Masaüstü modu │ │  36 px, tam genişlik
│ └──────────────────┴─────────────────┘ │
└────────────────────────────────────────┘
```

- **Seçili parça siyah dolgulu, beyaz yazılı.** Panelin tek güçlü öğesi budur, bu yüzden göz önce buraya gider. Diğer parça kum rengi zeminde.
- **Masaüstü modu**na basınca DeX masaüstü açılır, açık pencereler içine alınır, panel kapanır. **Pencere modu**na basınca masaüstü kapanır, uygulamalar telefonda bekler ve "Açık" listesinde görünür (önceki mesajdaki X önerisiyle aynı davranış; K15).
- **Bağlı değilken** anahtar çalışır ama yalnızca tercihi kaydeder ("bağlanınca bu modda aç"). Yanına küçük bir ipucu çıkar.
- Adlar çalışma adıdır (K1). Ad değişirse yalnızca bu iki etiket değişir.

---

## 9. Hâller

### 9.1 Bağlı değil — sekmeler gizli, tek görev

```
┌────────────────────────────────────────┐
│ ┌──┐ Telefon bağlı değil            ⋯  │
│ │📱│ ○ Son bağlantı: 12 dk önce        │
│ └──┘                                   │
├────────────────────────────────────────┤
│                                        │
│              ▯ (56 px çizgi)           │
│        Telefonunu USB ile tak          │
│   ya da kayıtlı bir telefona bağlan    │
│                                        │
│ KAYITLI TELEFONLAR                     │
│ ┌────────────────────────────────────┐ │
│ │ POCO X7 Pro · Wi-Fi     [ Bağlan ] │ │
│ └────────────────────────────────────┘ │
│ [ + Yeni telefon ekle ]                │
│                                        │
│ BAĞLANINCA AÇILACAK · 2 / 3            │  yalnızca bekleyen varsa
│ [WA WhatsApp ✕] [C Chrome ✕]           │
├────────────────────────────────────────┤
│ [ ▢ Pencere modu ● │ ▦ Masaüstü modu ] │
└────────────────────────────────────────┘
```

- **"Bağlan"**: kayıtlı telefon 5555 ile bağlanıyorsa önce güvenlik penceresi çıkar. 5555 hiçbir zaman sessizce bağlanmaz ✅ (önceki karar).
- **Bekleyenler** (rapor §5.11, K14): görev çubuğundaki sabitli bir uygulamaya basıldığında buraya eklenir. En çok 3 uygulama bekleyebilir, bağlanınca aynı anda en çok 2'si başlatılır. Dördüncüyü eklemeye çalışınca kısa bir uyarı çıkar: "En fazla 3 uygulama bekleyebilir".
- **Yeni telefon ekle:** kurulum sihirbazının eşleştirme adımını açar (onaylanan özellik 2).

### 9.2 Bağlanıyor

Aynı görünüm kullanılır, orta bölüm bir adım listesine döner:

```
│  ✓ Telefon bulundu                     │
│  ✓ Güvenli bağlantı kuruldu            │
│  ◌ Ekran hazırlanıyor…                 │
│  ○ Uygulamalar açılıyor (2)            │
│              [ Vazgeç ]                │
```

Bağlantı kurulunca sekmeler 150 ms içinde belirir ve panel **son kullanılan sekmeyle** açılır. Bekleyen uygulama varsa doğrudan **Uygulamalar** sekmesinde, o uygulamaların açıldığı "Açık" bölümüyle açılır.

### 9.3 Bağlantı koptu (panel açıkken)

Panel kapanmaz. Gövde 9.1 görünümüne geçer ve en üstte amber bir satır çıkar: **"Bağlantı koptu — yeniden deneniyor (2)"**. Mevcut kendiliğinden yeniden bağlanma çalışırken kullanıcıyı başka bir şeye yönlendirmez.

### 9.4 Arka planda (DeX masaüstü ve pencere yok)

Normal bağlı görünüm kullanılır. Gösterilen pencere olmadığı için görüntü akışı durmuştur; başlık alt satırına sessiz bir ek gelir: `USB · şifreli · %74 · beklemede`. Kullanıcı hiçbir şey yapmak zorunda değil, bilgi amaçlıdır.

---

## 10. Açma, kapama ve hafıza

| Olay | Davranış |
|---|---|
| Tepsi ikonuna sol tık | Aç/kapat (aç-kapat). Tıklama ile odak kaybının aynı anda gelmesi yüzünden panel kapanıp hemen yeniden açılabiliyor; ~150 ms bastırmayla önlenir ⚠️ |
| Tepsi ikonuna sağ tık | Panel değil, kısa menü: Paneli aç · Masaüstü modu · Ayarlar · Çık |
| Odak kaybı (başka yere tık) | Kapanır. **İstisna:** açık bir alt menü, sağ tık menüsü ya da sürükleme varsa kapanmaz |
| Esc | Arama doluysa aramayı temizler, açık bir ayrıntı görünümü varsa "geri" gider, değilse paneli kapatır |
| Genel kısayol (K9) | Uygulamalar sekmesiyle açılır, arama odakta |
| Panel yeniden açılınca | Son sekme, sekme içi kaydırma konumu ve arama metni (30 sn içindeyse) korunur |

---

## 11. Hareket

| Ne | Nasıl | Süre / eğri |
|---|---|---|
| Panel açılış | `translateY(8px) → 0` + `opacity 0 → 1` | 167 ms, `cubic-bezier(0, 0, 0, 1)` (Windows açılır panel eğrisi) |
| Panel kapanış | `opacity 1 → 0` + `translateY(0 → 4px)` | 120 ms, `ease-in` |
| Sekme çizgisi | Yaylı kayma (DeX Ayarları'yla aynı: stiffness 520, damping 40) | — |
| Sekme içeriği | `opacity` + `translateX(±12px)`; yön sekme sırasına göre | 160 ms |
| Ses balonu | `scale(0.96) → 1` + `opacity`, kökü simgede | 120 ms |
| Bağlı değil ↔ bağlı | Gövde solarak değişir, sekmeler 150 ms gecikmeyle aşağıdan belirir | 200 ms |
| Azaltılmış hareket | Tüm `translate`/`scale` kapanır, yalnızca 80 ms solma kalır | — |

---

## 12. Görsel belirteçler

| Belirteç | Açık tema | Koyu tema | Not |
|---|---|---|---|
| Panel zemini | `#FBFAF8`, %92 opaklık + Acrylic | `#211D19`, %92 + Acrylic | Windows 10'da düz renk |
| Kart zemini | `#F7F5F1` | `#2A2520` | Durum kartı, hedef kartı |
| Ana yazı / "açık" dolgusu | `#282019` | `#EBE7E2` | Koyu temada açık anahtar krem dolgulu, simge koyu |
| İkincil yazı | `#7A6F66` | `#A89E95` | |
| Kenar | `#D9D2C8`, 1 px | `#3A332D`, 1 px | |
| Kapalı anahtar | `#E8DCCB` | `#3A332D` | |
| Durum | yeşil `#3DA35D` · amber `#E0A12A` · kırmızı `#D14B3F` | aynı | Renk hiçbir zaman tek başına bilgi taşımaz; yanında yazı ya da simge olur |
| Köşe | panel **8 px** · kart 6 px · düğme 6 px · anahtar tam yuvarlak | | 8 px = Windows 11 açılır panel köşesi |
| Gölge | Windows 11 açılır panel gölgesi (DWM) + 1 px kenar | | |
| Yazı | Manrope Variable: 22 (sayı) · 13/600 (başlık) · 12 (gövde) · 11 (ikincil, sekme) · 10/700 büyük harf (bölüm başlığı, harf aralığı 0,06em) | | Rakamlar `tabular-nums` |
| Simgeler | Lucide, 16 px, çizgi 1,75 | | Özel olanlar: `PcReturnIcon`, `PhoneSoundIcon` |

💡 **Acrylic mi, düz renk mi?** Panel zemini Acrylic ama %92 krem renkle örtülüyor. Windows'un camsı hissi kalır, OpenDeX'in kağıt rengi okunur, yazı kontrastı duvar kâğıdına bağlı kalmaz (F2).

---

## 13. Erişilebilirlik

- Panel `role="dialog"` ve `aria-label="OpenDeX hızlı panel"`. Odak panelin içinde kalır, panel kapanınca Windows odağı geri verir.
- Sekmeler `role="tablist"` / `tab` / `tabpanel`; gezinme yalnızca seçili sekmeye düşer (DeX Ayarları'ndaki mevcut desen ✅).
- Yalnızca simgeden oluşan her düğmenin `aria-label`'ı ve ipucu vardır. Anahtarlar `aria-pressed` kullanır.
- Kontrast: ikincil yazı `#7A6F66` / `#FBFAF8` ≈ 4,9:1 (AA geçer). 10 px'lik bölüm başlıkları ana renk %70 ile ≥ 4,5:1 olmalı; uygulamada ölçülür.
- %100–200 ölçek ve Windows "Metin boyutu" ayarı: satırlar sabit piksel değil `rem` ile yazılır; panel genişliği metin büyüyünce 376 → 440'a kadar genişleyebilir.
- Yüksek kontrast (Windows "Karşıtlık temaları"): `forced-colors` altında Acrylic ve gölge kapanır, sistem renkleri kullanılır.

---

## 14. Frontend mimarisi (uygulayacak kişi için)

**Pencere.** Ayrı bir Tauri penceresi, etiketi `flyout`, adresi `/?flyout=1`. Çerçevesiz, görev çubuğunda görünmez, hep üstte, boyutu değiştirilemez. **Açılışta gizli olarak bir kez yaratılır**, sonra yalnızca gösterilip gizlenir; böylece tıklamayla açılması anında olur. Konumu Rust tarafı tepsi olayından hesaplar.

**Veri yolu** 💡: panel ana pencere üzerinden değil, **doğrudan backend'den** beslenir (REST + olay akışı). Nedeni şu: ana pencere gizliyken Windows onu kısabilir (rapor §7.2, Faz 0 S1). Panel ana pencereye bağlı olursa en çok gerektiği anda bayat veri gösterir. Yalnızca "son odaklanan pencere" bilgisi ana pencereden Tauri olayıyla (`opendex://focus`) gelir; Rust bu bilgiyi ayrıca saklar, panel açılırken ondan sorar.

**Klasör ve bileşenler** (`frontend/src/flyout/`):

```
flyout/
  FlyoutApp.jsx          kök: kabuk, hâl seçimi (bağlı/bağlanıyor/bağlı değil), klavye
  flyoutStore.js         zustand: sekme, arama, hedef pencere, bekleyenler (son sekme localStorage'da)
  FlyoutHeader.jsx       telefon, durum, 5555 satırı, ⋯ menüsü
  FlyoutModeSwitch.jsx   alt şerit
  panes/AppsPane.jsx     arama, Açık, Sabitlenmiş, Tümü (sanal liste), dosya bırakma katmanı
  panes/PhonePane.jsx    durum kartı, anahtar ızgarası + canlı satır, ses balonu, medya, kısayollar
  panes/WindowPane.jsx   hedef kartı + seçici, konum, ses, pencere, alt eylemler, boş hâl
  panes/ConnectPane.jsx  bağlı değil + bağlanıyor + bekleyenler
ui/UnderlineTabs.jsx     DexSettings'teki DexTabs'tan çıkarılan ortak sekme çubuğu (ikisi de kullanır)
```

**Yeniden kullanılanlar** (yeni mantık yazılmaz): `AppIcon`, `launcherModel` (arama + sıklık), hızlı kontrol merkezi anahtarları ve ayrıntı görünümleri, `AppMixerRow`, `audioRouting`, `WindowIcons`, Telefon Yükü ölçümü, DeX Ayarları (Görüntü satırı oraya derin bağlantı verir).

**Paket boyutu:** panel girişi ayrı ve hafif bir giriş noktasıdır. Masaüstü tuvali, video çözücüler ve tuş eşleme içeri alınmaz. Hedef: gösterildikten sonra ilk boyamanın 100 ms'nin altında olması.

**Testler** (Vitest): sekme klavye gezintisi; "son sekme Pencere ama pencere yok" → Uygulamalar; arama ↵ / Shift+↵; bekleyen sınırı (3); bağlı değil → bağlı geçişi; odak kaybında açık menü varken kapanmama; azaltılmış hareket.

---

## 15. Bilerek koymadıklarımız

- **Panel içinde bildirim listesi.** Bildirimler Windows Bildirim Merkezi'nde zaten var; ikinci bir liste karmaşa yaratır.
- **Ayrı alt şerit** (Dosyalar / Ekran görüntüsü / Bildirimler / Güncelle). Dosyalar Telefon'a, ekran görüntüsü Pencere'ye, güncellemeler `⋯` menüsüne dağıtıldı.
- **"DeX moduna geç" diye ayrı bir düğme.** Mod anahtarı aynı işi yapıyor ve hangi modda olduğunu da gösteriyor.
- **Anahtar ızgarasında yazılar.** Yerine tek canlı durum satırı var (önceki "yalnızca simge" kararın korunuyor).
- **Dördüncü sekme.** Üç sekmeyle her sekme adı tam yazılabiliyor. Dördüncü sekme gelirse adlar kısalır ya da yalnızca simge kalır; sekme çubuğunun okunurluğu biter.

---

## 16. Senin vereceğin kararlar

> **2026-12-05: F1–F5 önerildiği gibi kabul edildi.** Çalışan prototip: `flyout-prototype/` (bkz. README).

| # | Soru | Önerim |
|---|---|---|
| F1 | Panel boyutu: 376 × 560, sabit | Sabit. Sekme değişince zıplamaması bu tasarımın temeli |
| F2 | Zemin: Acrylic + %92 krem / düz krem | Acrylic + %92 krem |
| F3 | Panel hangi sekmeyle açılsın | ~~Son kullanılan~~ → **Revize: her zaman Telefon** (kullanıcı, 2026-12-05); kısayolla açılınca Uygulamalar |
| F4 | Pencere sekmesinin adı: odaktaki uygulamanın adı (`Chrome`) / sabit `Pencere` | Uygulamanın adı; pencere yoksa `Pencere` |
| F5 | Telefon sekmesindeki kısayollar: Dosyalar · Pano · Telefon ekranı | Bu üçü; en çok üç tane |

---

## 17. Nano Banana istemleri (bu tasarım için)

Kullanım öncekiyle aynı: **"Tam metin" kutusunu olduğu gibi kopyala.** Kutunun başında taban blok, ortada sahne, sonda "Avoid" satırı var.
Bu istemler **yakın çekim** ister: tüm ekran yerine sağ alt köşenin kırpılmış görüntüsü. Panel 4K ekranda küçük kalıyor, yakın çekimde yazılar okunur hâle geliyor. Taban blokta köşe yarıçapı bu tasarıma göre **8 px** olarak güncellendi.
**Tutarlılık için:** A'yı beğenince B–F'yi **aynı sohbette düzenleme olarak** iste: *"Same crop, same panel frame; switch to the 'Telefon' tab: …"*.

### A. Uygulamalar sekmesi (bağlı)  ·  oran 3:4

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. The flyout has an 8 px corner radius like native Windows 11 flyouts, inner cards and buttons 6 px, toggle buttons fully circular, the native Windows 11 flyout shadow plus a 1 px hairline border, and a faint Acrylic blur of the wallpaper behind a 92 % opaque warm surface. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: The OpenDeX quick panel, a system-tray flyout, is open above the taskbar, its right edge aligned with the OpenDeX tray icon (a small outlined desktop window with a phone overlapping its lower-right corner), which shows a pressed highlight. The panel is 376 px wide and 560 px tall.
Header (56 px): left, a 32 px rounded square with a phone outline icon and a small green dot on its corner; next to it bold "POCO X7 Pro" and below it, in secondary text, "USB · şifreli · %74". Far right: a ghost "⋯" icon button.
Tab bar (40 px, three equal columns, hairline border below): "Uygulamalar" with a grid icon (selected: ink text and a 2 px rounded ink underline beneath it), "Telefon" with a phone icon (secondary text), and "Chrome" with a tiny Chrome logo (secondary text).
Body: a search field with a magnifier icon and the placeholder "Uygulama ara…". Section label "AÇIK · 3" (10 px uppercase, letter-spaced, secondary colour), then three 52 px rounded tiles side by side: a YouTube Music icon with a tiny play badge labelled "YT Music", a Chrome icon labelled "Chrome", a WhatsApp icon with a tiny phone badge labelled "WhatsApp". Section label "SABİTLENMİŞ", then a 5-column grid of app icons with 11 px labels: "YouTube", "WhatsApp", "Instagram", "Play Store", "Chrome", "Haritalar", "Kamera", "Notlar", "Takvim". Section label "TÜM UYGULAMALAR", then a list of 36 px rows with small icons, a sticky letter "A" on the left: "Ayarlar", "Authenticator", then letter "B": "BiP"; the list fades out under the footer.
Footer (52 px, hairline border above): a full-width two-part segmented control; the left part "Pencere modu" with a single-window icon is selected (filled ink #282019, white text), the right part "Masaüstü modu" with a grid icon sits on a light tan track.
Calm, airy, generous whitespace; feels native to Windows 11.
Framing: a cropped close-up of the bottom-right corner of the screen (portrait 3:4 crop), showing the whole panel, a little Bloom wallpaper around it, and the right end of the taskbar with the system tray and clock below it.
Aspect ratio 3:4. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism, a second floating panel, English tab labels.
```

### B. Telefon sekmesi + ses balonu açık  ·  oran 3:4

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. The flyout has an 8 px corner radius like native Windows 11 flyouts, inner cards and buttons 6 px, toggle buttons fully circular, the native Windows 11 flyout shadow plus a 1 px hairline border, and a faint Acrylic blur of the wallpaper behind a 92 % opaque warm surface. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: The same OpenDeX quick panel above the taskbar (376 x 560 px, same header "POCO X7 Pro" / "USB · şifreli · %74" and the same footer segmented control with "Pencere modu" selected and "Masaüstü modu"). In the tab bar, "Telefon" is now selected (ink text, 2 px ink underline); "Uygulamalar" and "Chrome" are secondary.
Body, top: a status card (warm off-white #F7F5F1, 6 px radius): a large tabular number "%74" on the left, and on the right a small lightning icon with "Şarj oluyor"; under it a slim 10-segment battery bar, 7 segments filled ink; under that in secondary text "36 °C · Yük düşük · USB 3 · 4 ms".
Then a 4 x 2 grid of 44 px circular icon-only buttons with NO text labels: row 1: Wi-Fi (on), Bluetooth (on), mobile data arrows (on), speaker (on); row 2: moon (off), flashlight (off), phone-screen-off icon (off), sun (on). On = filled ink circle with a white outline icon; off = light tan #E8DCCB circle with an ink outline icon. The mouse pointer hovers the speaker button: directly above it floats a small rounded balloon with a horizontal volume slider at about 62 % and the tabular label "62 %", with a tiny pointer toward the speaker. Under the grid, one line of secondary text: "Ses · Medya · 62 %".
Section label "ŞİMDİ ÇALIYOR" (10 px uppercase, letter-spaced): a card with a 40 px warm-toned album art square, bold "Yağmur Sonrası", secondary "Deniz Aksoy", and previous / pause / next icons on the right.
Section label "KISAYOLLAR": three light outlined buttons in a row: a folder icon "Dosyalar", a clipboard icon "Pano", a phone icon "Telefon ekranı".
Framing: a cropped close-up of the bottom-right corner of the screen (portrait 3:4 crop) with the panel, a little wallpaper and the tray area of the taskbar.
Aspect ratio 3:4. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism, a second floating panel, English tab labels.
```

### C. Pencere sekmesi — arkada açık Chrome penceresi  ·  oran 16:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. The flyout has an 8 px corner radius like native Windows 11 flyouts, inner cards and buttons 6 px, toggle buttons fully circular, the native Windows 11 flyout shadow plus a 1 px hairline border, and a faint Acrylic blur of the wallpaper behind a 92 % opaque warm surface. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: On the left two thirds of the desktop, a frameless OpenDeX app window shows a phone app (Chrome on a mobile news page) at 1280x800, with a thin warm OpenDeX title bar showing a small Chrome icon and "Chrome". On the right, the OpenDeX quick panel is open above the taskbar (376 x 560 px, header "POCO X7 Pro" / "USB · şifreli · %74", footer segmented control "Pencere modu" selected | "Masaüstü modu").
In the tab bar the third tab, showing a tiny Chrome logo and "Chrome", is selected (ink underline); "Uygulamalar" and "Telefon" are secondary.
Body: a target card (warm off-white, 6 px radius): a 32 px Chrome icon, bold "Chrome", a small chevron-down on the right, and below the name in secondary text "Bilgisayarda · 1280×800 · 60 FPS".
Section label "KONUM": a two-part segmented control, left "Bilgisayarda" with a monitor-with-arrow icon (selected, filled ink, white text), right "Telefonda" with a phone icon.
Section label "SES": a three-part segmented control "PC" (selected), "Telefon", "İkisi"; under it a speaker icon, a horizontal slider at 62 % and "62 %".
Section label "PENCERE": a row "Üstte tut" with an off toggle switch on the right; a row "Görüntü" with secondary "Dinamik · 200 DPI" and a chevron-right.
Bottom of the body: two light outlined buttons side by side, a camera icon "Ekran görüntüsü" and "Pencereyi kapat".
Framing: the full desktop, flat screenshot.
Aspect ratio 16:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism, a second floating panel, English tab labels.
```

### D. Uygulamalar — arama  ·  oran 3:4

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. The flyout has an 8 px corner radius like native Windows 11 flyouts, inner cards and buttons 6 px, toggle buttons fully circular, the native Windows 11 flyout shadow plus a 1 px hairline border, and a faint Acrylic blur of the wallpaper behind a 92 % opaque warm surface. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: The same OpenDeX quick panel above the taskbar (376 x 560 px, same header and footer), "Uygulamalar" tab selected. The search field contains the typed text "wh" with a blinking caret and a small clear "✕" on the right; the field has a 2 px ink focus ring.
Below it only search results, the other sections are hidden: the first row is highlighted with a tan #E8DCCB background and 6 px radius: a WhatsApp icon, "WhatsApp" with the letters "Wh" in bold, and a small return-key glyph "↵" on the right. Then plain rows: a WhatsApp Business icon "WhatsApp Business", a weather app icon "Weather". The rest of the body is empty calm whitespace.
At the very bottom of the body, small secondary hint text: "↵ pencerede aç · Shift+↵ telefonda aç".
Framing: a cropped close-up of the bottom-right corner of the screen (portrait 3:4 crop) with the panel, a little wallpaper and the tray area of the taskbar.
Aspect ratio 3:4. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism, a second floating panel, English tab labels.
```

### E. Telefon bağlı değil + bekleyen uygulamalar  ·  oran 3:4

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. The flyout has an 8 px corner radius like native Windows 11 flyouts, inner cards and buttons 6 px, toggle buttons fully circular, the native Windows 11 flyout shadow plus a 1 px hairline border, and a faint Acrylic blur of the wallpaper behind a 92 % opaque warm surface. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: The same OpenDeX quick panel above the taskbar (376 x 560 px), now in its disconnected state: there is NO tab bar.
Header: a 32 px rounded square with a phone outline icon and a small grey dot; bold "Telefon bağlı değil"; below it in secondary text "Son bağlantı: 12 dk önce"; a ghost "⋯" on the right.
Body, centred: a 56 px thin-line phone illustration in secondary colour, then "Telefonunu USB ile tak" (13 px, semibold) and under it "ya da kayıtlı bir telefona bağlan" (secondary).
Section label "KAYITLI TELEFONLAR" (10 px uppercase, letter-spaced): one card row with a phone icon, "POCO X7 Pro · Wi-Fi" and a small filled ink button "Bağlan" on the right. Under it a ghost button with a plus icon "Yeni telefon ekle".
Section label "BAĞLANINCA AÇILACAK · 2 / 3": two pill chips with app icons and small "✕" buttons: "WhatsApp" and "Chrome".
Footer unchanged: segmented control "Pencere modu" selected | "Masaüstü modu".
Mood: calm and reassuring, not an error screen; no red.
Framing: a cropped close-up of the bottom-right corner of the screen (portrait 3:4 crop) with the panel, a little wallpaper and the tray area of the taskbar.
Aspect ratio 3:4. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism, a second floating panel, English tab labels.
```

### F. Koyu tema — Telefon sekmesi  ·  oran 3:4

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. The flyout has an 8 px corner radius like native Windows 11 flyouts, inner cards and buttons 6 px, toggle buttons fully circular, the native Windows 11 flyout shadow plus a 1 px hairline border, and a faint Acrylic blur of the wallpaper behind a 92 % opaque warm surface. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: Dark variant. Windows 11 in dark mode with the dark "Bloom" wallpaper and a dark Mica taskbar. The OpenDeX quick panel is open above the taskbar (376 x 560 px) with a dark warm surface #211D19 (slightly translucent Acrylic), cream text #EBE7E2, secondary text #A89E95, hairline borders #3A332D.
Header "POCO X7 Pro" / "USB · şifreli · %74" with a green dot; tab bar with "Telefon" selected (cream text and a cream underline), "Uygulamalar" and "Chrome" muted.
Body: the status card (#2A2520) with a large "%74", "Şarj oluyor" with a lightning icon, a 10-segment bar with 7 cream segments, and "36 °C · Yük düşük · USB 3 · 4 ms". A 4 x 2 grid of 44 px circular icon-only buttons: on = cream-filled circle with a dark ink icon (Wi-Fi, Bluetooth, mobile data, speaker, sun), off = #3A332D circle with a cream outline icon (moon, flashlight, phone-screen-off). Under the grid: "Wi-Fi · Ev_Ağı_5G · güçlü". Section "KISAYOLLAR" with three outlined buttons "Dosyalar", "Pano", "Telefon ekranı". No media card.
Footer: segmented control, "Pencere modu" selected (cream fill, dark text), "Masaüstü modu" on a #3A332D track.
Framing: a cropped close-up of the bottom-right corner of the screen (portrait 3:4 crop) with the panel, a little wallpaper and the tray area of the taskbar.
Aspect ratio 3:4. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism, a second floating panel, English tab labels.
```
