# OpenDeX — Nano Banana görsel istemleri (Windows 11 ortamında)

> Kaynak tasarım: `WINDOWS_ENTEGRASYON_RAPORU.md` §5.5-5.12 (hızlı panel, bildirimler, görev çubuğu, Pencere modu). Her istem **bağımsızdır**: taban blok başına eklenmiştir, kopyala-yapıştır yeter. Görsel dil: gerçek OpenDeX ekran görüntülerinden (`docs/images/live/`) ve `frontend/src/index.css` belirteçlerinden alındı.

> **2026-12-05:** flyout sıfırdan yeniden tasarlandı (`FLYOUT_TASARIMI.md`). **İstem 1, 3, 4 ve 5 eskidi**; flyout için `FLYOUT_TASARIMI.md` §17'deki A–F istemlerini kullan. Diğer istemler (bildirim, görev çubuğu, pencereler, sihirbaz…) geçerli.

## Nasıl kullanılır

1. **Her istemin başına TABAN BLOĞU yapıştır** (aşağıdaki "Tam metin" bölümlerinde zaten ekli). Taban blok Windows 11 ortamını ve OpenDeX görsel dilini sabitler; böylece 13 görsel aynı dünyadan çıkar.
2. **Referans görsel ekle:** gerçek bir OpenDeX ekran görüntüsünü (ör. `docs/images/live/quick-settings.webp` → PNG'ye çevirip) yükle ve şunu ekle: *"Use the attached screenshot only as a style reference for colours, rounding and typography; design a NEW panel, do not copy its layout."* Renk ve köşe dili belirgin biçimde yaklaşır.
3. **Model:** Nano Banana Pro (Gemini 3 Pro Image) yazı ve düzen için belirgin daha iyi; Nano Banana (Flash Image) hızlı taslak içindir. Çözünürlük: Pro'da 2K-4K, 16:9. Güncel adı/sürümü değişmiş olabilir; ilkeler aynı.
4. **Türkçe karakterler:** modeller ı, İ, ş, ğ'yi bozabilir. Çıktıda yanlış harf varsa yeniden üretme; **düzenleme turu** iste: *"Keep everything exactly the same; only fix the text in the button to read 'DeX moduna geç' with the correct Turkish characters."* Önce İngilizce metinle düzeni oturtup sonra Türkçeye düzelttirmek de işe yarar.
5. **Tutarlılık için düzenleme zinciri:** 1 numaralı görseli beğenince diğer panel hâllerini **aynı sohbette düzenleme olarak** iste: *"Same desktop and same panel; now show the 'phone not connected' state: ..."* — sıfırdan üretmekten daha tutarlı olur.
6. **Karanlık tema:** her isteme şunu ekleyerek: *"Dark variant: Windows 11 dark mode, dark wallpaper, panel surface #211D19 with cream #EBE7E2 text, 'on' buttons filled cream with ink icons."*
7. **Dürüst not:** bunlar **ilham/hizalama görselidir, teknik şartname değildir.** Piksel ölçüleri, yazı ve simgeler yaklaşıktır; uygulamada gerçek bileşenler (Tailwind belirteçleri, Lucide simgeleri, Manrope) belirler. Telefon uygulaması simgeleri model tarafından yeniden çizilir; marka kuralı gereği Samsung/Apple logosu istenmemiştir.
8. **Metinler çalışma adıdır:** "Pencere modu / Masaüstü modu" adları kesinleşmedi (rapor K1). Ad değişirse yalnız tırnak içindeki metinleri değiştir.


## Taban blok (hepsinin başına)

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.
```

## Kaçınılacaklar (hepsinin sonuna)

```text
Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

## İstemler

### 1. Hızlı panel (flyout) — bağlı, ana görünüm  ·  oran 16:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: the OpenDeX quick panel (a system-tray flyout) is open in the bottom-right corner, floating 12 px above the taskbar with its right edge aligned to the system tray. The OpenDeX tray icon (a small outlined desktop window with a blue phone overlapping its lower-right corner, ink-dark) shows a pressed, highlighted state. Around the panel: empty wallpaper, no other windows. The panel is 380 px wide and about 640 px tall, near-white surface with light Acrylic, 16 px radius, soft shadow, 1 px border.
Top to bottom:
1) Header row: a small green status dot, bold "POCO X7 Pro", and beneath it in secondary text with tiny icons: a lock icon "USB · şifreli", a battery icon "%74", a thermometer icon "36 °C". A ghost gear icon button sits at the far right. Under the header, one full-width calm outlined button with an expand-diagonal icon: "DeX moduna geç" - the only prominent button on the panel.
2) One row of six circular 40 px icon buttons, evenly spaced, with NO text labels: Wi-Fi, Bluetooth, mobile data (two arrows), speaker, silent-mode moon, flashlight. 'On' = filled ink circle with a white icon (Wi-Fi, Bluetooth, mobile data and speaker are on); 'off' = light warm-grey circle with an outline icon (silent mode and flashlight are off). A tiny status dot on the Wi-Fi button.
3) A thin media row: 40 px rounded album art, bold "Yağmur Sonrası", secondary "Deniz Aksoy", and three small transport icons (previous, pause, next).
4) Section label "Uygulamalar" in 11 px uppercase with letter-spacing, a search field with a magnifier and the placeholder "Uygulama ara…", then a 5x2 grid of app icons with 11 px labels: "YouTube", "WhatsApp", "Instagram", "Play Store", "Chrome", "Haritalar", "Kamera", "Notlar", "Takvim", and a last tile with a chevron labelled "Tümü". Under the grid, one slim row: a tiny green phone chip "Telefonda", the text "Instagram açık", and a small ghost button "PC'ye getir".
5) A collapsed row: a monitor icon, "Görüntü", right-aligned monospaced "Dinamik · 200 DPI · 30 FPS", and a chevron-down.
6) A bottom strip of four icon buttons with tiny labels: "Dosyalar", "Ekran görüntüsü", "Bildirimler" (a small red badge "3"), "Güncelle" (a small blue dot).
Mood: calm, uncluttered, generous whitespace, feels native to Windows 11.

Aspect ratio 16:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

### 2. Ses simgesine gelince açılan balon sürgü (yakın çekim)  ·  oran 4:3

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: a tight crop (about 2x zoom) of the upper half of the same OpenDeX quick panel on the Windows 11 desktop, focusing on the header and the row of six circular icon buttons (Wi-Fi, Bluetooth, mobile data, speaker, silent mode, flashlight - no text labels). The mouse cursor (white Windows arrow with a black outline) hovers over the speaker button, which shows a subtle lighter ring. Directly above the speaker button floats a pill-shaped bubble that overlays the header without moving any other element: inside it a small speaker icon, a horizontal slider track about 160 px long filled to 62% in ink #282019 with a round white thumb with a soft shadow, and the numeric label "%62" at the right; the bubble has a tiny tail pointing down at the button, a 1 px border and a soft shadow. The neighbouring icon buttons are unchanged. Header text visible above: bold "POCO X7 Pro" and "USB · şifreli · %74 · 36 °C". Keep it crisp and minimal.

Aspect ratio 4:3. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

### 3. Hızlı panel — telefon bağlı değil + bekleyen uygulamalar  ·  oran 16:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: the same OpenDeX quick panel open at the bottom-right of the Windows 11 desktop, but in its 'phone not connected' state. The tray icon is grey. Panel content, top to bottom:
1) Header: a hollow grey circle, bold "Telefon bağlı değil", secondary text "USB ile tak ya da kodla bağlan".
2) A full-width ink-filled primary button with a plug icon: "Telefona bağlan".
3) A small section "Kayıtlı cihazlar" with one row: a phone icon, "POCO X7 Pro", secondary "Wi-Fi · dün bağlandı", and a small outlined button "Bağlan". Under it a quiet amber info line with a shield icon: "Şifresiz bağlantı (5555) — güvenlik kontrolü yapılır".
4) A section "Bağlanınca açılacak" with three removable chips, each with its app icon and a small x: "WhatsApp", "Play Store", "YouTube"; below in secondary text "En çok 3 uygulama".
5) The app grid below is visible but faded to 45% opacity (icons "Instagram", "Chrome", "Haritalar", "Kamera"), signalling that apps will open after connecting.
The Windows taskbar shows a pinned Play Store icon with a hollow (not running) state indicator. Calm, friendly, no red error styling.

Aspect ratio 16:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

### 4. Hızlı panel — 'Görüntü' (hızlı DeX ayarları) açık  ·  oran 16:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: the OpenDeX quick panel open at the bottom-right of the Windows 11 desktop, taller than usual (about 70% of the screen height), with the collapsed "Görüntü" row now expanded. The upper blocks (header "POCO X7 Pro", the six-icon strip) are visible but compact; the app grid is scrolled out of view. The expanded block contains, with 12 px spacing:
- A header row: monitor icon, "Görüntü", right-aligned monospaced "Dinamik · 200 DPI · 30 FPS", and a chevron-up.
- "Çözünürlük kipi": a three-option segmented control "Dinamik" (selected, ink fill), "1080p", "2K".
- "DPI": five small chips "180", "200" (selected), "220", "240", "340".
- "FPS": a three-option segmented control "15", "30" (selected), "60".
- "Ses çıkışı": a three-option segmented control with icons "Telefon", "DeX" (selected), "İkisi".
- "Telefona aktarma": a two-option segmented control "Tam ekran" (selected), "Serbest pencere".
- A quiet text link at the bottom: "Tüm ayarlar ›".
Segmented controls have an 8 px radius, selected segments are ink-filled with white text, unselected are transparent on a warm-grey track. Everything aligned to a 4 px grid, feels like a native Windows 11 settings flyout.

Aspect ratio 16:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

### 5. Hızlı panel — uygulama araması ve sağ tık menüsü  ·  oran 16:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: the OpenDeX quick panel open at the bottom-right of the Windows 11 desktop in its search state. The search field is focused with a thin ink focus ring and contains the text "ins"; below it a result list shows app rows with 32 px icons: "Instagram" (highlighted row in tan #E8DCCB, with a small "Telefonda" green chip), "Instagram Lite", "Insight Timer". A Windows 11 style context menu (rounded 8 px, Mica, white, thin border, soft shadow) is open beside the highlighted "Instagram" row, floating to the left of the panel, with exactly these items and icons: "Telefonda aç", "Panele sabitle", "Windows'a ekle (Başlat / görev çubuğu)", a divider, "Kısayol oluştur". The mouse cursor is over the menu. The rest of the panel (header "POCO X7 Pro", icon strip) is visible but dimmed slightly. Crisp, native-looking.

Aspect ratio 16:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

### 6. Windows bildirimleri (toast) — mesaj ve doğrulama kodu  ·  oran 16:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: the Windows 11 desktop with a light-theme Word-like document window in the background (generic Turkish text lines, no readable brand marks). In the bottom-right, above the taskbar, two stacked native Windows 11 toast notifications (8 px radius, Acrylic, 1 px border, 360 px wide).
Toast A: on the left a 44 px rounded WhatsApp icon with a tiny OpenDeX badge at its lower-right; top line in small secondary text "OpenDeX · POCO X7 Pro" with "⋯" and "✕" at the right; bold title "Ayşe"; body "Akşam gelir misin? Seni bekliyoruz."; small footer text "WhatsApp"; below, a row of three equal buttons: "Yanıtla", "Aç", "Okundu".
Toast B (above it): a blue Messages icon with the same tiny OpenDeX badge; top line "OpenDeX · POCO X7 Pro"; bold title "Mesajlar"; body "Doğrulama kodu: 482 913. Kimseyle paylaşmayın."; two buttons "Kopyala" and "Kapat".
The taskbar below shows the OpenDeX tray icon in the system tray with a small red dot. Authentic Windows 11 toast styling, crisp.

Aspect ratio 16:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

### 7. Görev çubuğu — her telefon uygulaması kendi simgesiyle  ·  oran 21:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: a wide crop of the bottom of a Windows 11 desktop (the full-width taskbar and a little wallpaper above it). Centered taskbar icons, left to right: Start, Search, File Explorer, Edge, then a subtle separator, then four phone-app buttons that each show their OWN app icon (not an OpenDeX icon): WhatsApp (running: short ink underline indicator, a red circular overlay badge with "3" at its lower-right corner), Play Store (running: underline), YouTube (running: a thin green progress bar along the bottom of the button to show a file transfer), Instagram (pinned but not running: no indicator). Above the WhatsApp button a Windows 11 hover thumbnail preview card is open (8 px radius, title "WhatsApp", a small live preview of a chat window with a close x). At the right end: the system tray with the chevron, a small OpenDeX tray icon, Wi-Fi, speaker, battery, clock "14:32" and date "04.12.2026". Everything crisp and authentic.

Aspect ratio 21:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

### 8. Pencere modu — iki telefon uygulaması kendi Windows penceresinde  ·  oran 16:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: a full Windows 11 desktop showing 'window mode': two phone apps running as normal, separate Windows windows snapped side by side with a 8 px gap: on the left (about 40% width) a "WhatsApp" window showing a Turkish chat list and a conversation; on the right (about 60%) a "YouTube" window showing a video grid. Each window has a slim 32 px custom header (warm paper colour #F7F5F1, 1 px bottom border) containing: the app icon, the app title, and on the right a back chevron, a speaker-with-phone icon, a phone icon, a sliders icon, minimize, maximize and close buttons - small 24 px ghost buttons in Lucide outline style. Windows corners are 8 px with the standard Windows 11 shadow. There is NO OpenDeX desktop shell, NO OpenDeX bottom bar and NO desktop icons. The Windows taskbar below shows File Explorer, Edge, and two separate buttons with their own icons (WhatsApp with a red badge "3", YouTube), plus the small OpenDeX tray icon in the system tray. Authentic, crisp, convincing app contents in Turkish.

Aspect ratio 16:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

### 9. Ana Sayfa penceresi (normal uygulama gibi)  ·  oran 16:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: the OpenDeX home window, about 1040x680 px, centered on the Windows 11 desktop (Mica title bar with an OpenDeX icon, title "OpenDeX", and minimize/maximize/close). Content on a warm paper background (#F7F5F1), 24 px padding:
- Top device card: a green dot, bold "POCO X7 Pro", secondary "USB · şifreli · %74", and an outlined button "Bağlantıyı kes" at the right.
- Below, two equal mode cards side by side with 16 px radius. Left card (selected: ink 2 px border, a check badge): title "Pencere modu", description "Uygulamalar Windows'ta kendi penceresinde açılır", a small illustration of two floating app windows over a desktop, a quiet label "Etkin". Right card: title "Masaüstü modu", description "Tam masaüstü: görev çubuğu, simgeler, paneller", an illustration of a full desktop with a bottom bar, and an ink-filled button "Masaüstü modunu aç".
- Below: the section "Uygulamalar" with a search field "Uygulama ara…" and a row of large app icons with labels ("YouTube", "WhatsApp", "Instagram", "Play Store", "Chrome", "Haritalar", "Telegram").
- A bottom row of four quiet buttons with icons: "Dosyalar", "Ekran görüntüsü", "APK yükle", "Güncellemeler".
Clean, spacious, native-feeling.

Aspect ratio 16:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

### 10. İlk açılış sihirbazı — mod seçimi  ·  oran 16:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: a modal OpenDeX setup window, about 760x520 px, centered on a dimmed Windows 11 desktop (the wallpaper blurred and darkened 35%). Warm paper surface, 16 px radius, soft shadow. Top: a small step indicator "2 / 5" with five dots (two filled in ink). Title (large, bold): "OpenDeX'i nasıl kullanmak istersin?". Two large selectable cards side by side. Left card (selected, 2 px ink border, a "Önerilen" tan chip): an illustration of three separate app windows floating on a Windows desktop with the normal Windows taskbar; title "Pencere modu"; text "Uygulamalar Windows'ta kendi penceresinde açılır." Right card: an illustration of a full tablet-style desktop with a bottom bar and app icons; title "Masaüstü modu"; text "Görev çubuğu ve simgelerle tam masaüstü." Below the cards a quiet line "Sonradan Ayarlar'dan değiştirebilirsin." Footer: a ghost button "Geri" on the left and an ink-filled button "Devam" on the right. Illustrations are flat, minimal line-and-fill vector art in the OpenDeX palette (ink, tan, blue #2A78D6 accents).

Aspect ratio 16:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

### 11. Tepsi ikonu — taşma menüsü ve sağ tık menüsü  ·  oran 16:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: a 2x zoomed crop of the bottom-right of a Windows 11 desktop. The system tray overflow flyout ("hidden icons", opened with the chevron) floats above the tray showing a 4x2 grid of small tray icons; among them the OpenDeX icon (a small outlined desktop window with a blue phone at its lower-right corner) is highlighted and has a tiny green dot. Next to it a Windows 11 style context menu (8 px radius, Mica, thin border) is open for the OpenDeX icon with exactly these items: "Ana Sayfa", "DeX moduna geç" (bold), a divider, "Bağlantıyı kes", "Güncellemeleri denetle", "Ayarlar", a divider, "Çıkış". The taskbar below shows the tray with Wi-Fi, speaker, battery, clock "14:32" and date "04.12.2026". The mouse cursor rests on "DeX moduna geç". Crisp, authentic.

Aspect ratio 16:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

### 12. DeX masaüstünde çarpıya basınca çıkan soru  ·  oran 16:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: the OpenDeX desktop mode (a full-screen desktop with app icons in a grid on the left, a translucent beige bottom bar with app icons, and a floating app window slightly blurred) dimmed behind a small centered dialog (about 460x240 px, warm paper surface, 16 px radius, soft shadow). Title: "DeX modundan çıkılsın mı?" Body text: "Açık uygulamalar pencere moduna çıkar; OpenDeX tepside çalışmaya devam eder." A checkbox with the label "Bir daha sorma". Three buttons at the bottom right: an ink-filled primary "Pencere moduna geç", an outlined "Tamamen kapat", and a ghost "Vazgeç". Calm, clear, no red warning styling; the destructive option "Tamamen kapat" is only outlined.

Aspect ratio 16:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```

### 13. Tanıtım fotoğrafı (isteğe bağlı) — masada gerçek ortam  ·  oran 16:9

**Tam metin (taban + sahne + kaçınılacaklar):**

```text
Create a pixel-perfect UI screenshot (not a photograph) of a real Windows 11 24H2 desktop, as captured with the Snipping Tool at 125% display scaling on a 16:9 3840x2160 monitor: flat, front-on, razor-sharp, no monitor bezel, no glare, no perspective, no film grain, no watermark. Windows chrome is authentic: a centered Windows 11 taskbar with Mica translucency at the bottom, the system tray on the right (chevron, Wi-Fi, speaker and battery icons, clock "14:32" above the date "04.12.2026"), Segoe UI Variable text. Wallpaper: the default Windows 11 light-blue "Bloom" (unless a dark variant is requested). All on-screen text is Turkish and must be spelled exactly as written between quotation marks, with correct Turkish letters (ı İ ş Ş ğ Ğ ü Ü ö Ö ç Ç); never invent extra words, never show gibberish or placeholder text.
OpenDeX design language (for every OpenDeX surface): a warm neutral "paper" palette - panel surface #FBFAF8, page #F7F5F1, ink #282019 (also the fill of every "on" button, with white icons), secondary text #7A6F66, 1 px hairline borders #D9D2C8, tan accent #E8DCCB, connected green #3DA35D, warning amber #E0A12A, error red #D14B3F. Typeface Manrope (geometric humanist sans), 11-13 px UI text, 600-weight labels, tabular numerals. Panels have a 16 px corner radius, tiles 10 px, buttons 8 px, a soft diffuse drop shadow plus a 1 px inner border, and a faint Acrylic blur of the wallpaper behind. Icons are Lucide-style outline icons, 1.75 px stroke, rounded caps. Android app icons (WhatsApp, YouTube, Instagram, Chrome, Google Maps, Play Store, Camera, Notes, Calendar) are simplified but instantly recognisable in their real brand colours.

Scene: a photorealistic, editorial-quality photograph (this one IS a photo) of a tidy wooden desk in soft daylight: a thin-bezel 27-inch monitor showing a Windows 11 desktop with the OpenDeX quick panel open at the bottom-right (readable header "POCO X7 Pro" and a six-icon strip), two phone-app windows (WhatsApp and YouTube) open in separate Windows windows on the left; a modern Android phone lies flat beside the keyboard connected with a USB-C cable, its screen dark. Warm neutral colour grading matching a cream-and-ink palette, shallow depth of field, natural reflections kept subtle, no brand logos on the hardware, no people. Shot at eye level, 35 mm, f/2.8, calm and premium.

Aspect ratio 16:9. High resolution, crisp text.

Avoid: a photo of a monitor, reflections, tilted perspective, extra Windows widgets or pop-ups, English UI text, garbled or misspelled letters, lorem ipsum, Samsung/Apple/Xiaomi logos, cartoon style, 3D-render look, neon gradients, drop-shadow-heavy skeuomorphism.
```
