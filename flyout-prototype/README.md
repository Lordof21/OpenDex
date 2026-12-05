# OpenDeX hızlı panel (flyout) — prototip

Tepsi panelinin **yalnız frontend, sahte verili, tek başına çalışan** prototipi. Backend, Tauri ya da telefon gerekmez.
Tasarım şartnamesi: [`../FLYOUT_TASARIMI.md`](../FLYOUT_TASARIMI.md) (F1–F5 kabul edildi, 2026-12-05).

```bash
cd flyout-prototype
npm install
npm run dev      # http://localhost:5180
npm test         # kural testleri + duman testleri (36)
npm run build    # dist/
```

## Ne görürsün

Tarayıcıda sahte bir Windows 11 masaüstü açılır. **Saatin yanındaki OpenDeX simgesine** tıklayınca panel **Telefon** sekmesiyle açılır (sıra: Telefon · Uygulamalar · Pencere).

**Pencere sekmesi = Hızlı DeX'in tamamı, uygulama bazında:** Kontrol · Yoğunluk (Özel DPI, Target DP, Oto'ya sağ tık → Yakın/Orta/Geniş, Telefon ölçeği, Flex DP kilidi) · Görüntü (çözünürlük + özel boyut, sığdırma, başlık, ön-iniş) | Genel (tüm uygulamalar: genel, akış, sistem). Hedef kartının durum satırı her değişiklikte canlı güncellenir.

**Başlıkta "DeX'e geç":** alt şerit yok; panelin tek dolgulu düğmesi başlıkta (DeX açıkken "DeX'ten çık", Ctrl+D).

**Medya — DeX tasarımının birebir aynısı, flyout ölçüsünde:** Telefon sekmesindeki kart DeX görev çubuğu medya kartıdır (bulanık kapak zemini, kapak köşesinde oturum sayısı, ekolayzer, ince konum çubuğu; önceki/sonraki yalnız üzerine gelince). Kapağa ya da ada tıklayınca **Medya merkezi** ("Afiş") sekme gövdesini kenardan kenara doldurur: kapak (tek esnek öğe, 120–240 px; Ken Burns, duraklayınca kararma, yönlü kapak geçişi + ışık süpürmesi), üstünde ‹ geri · uygulama ↗ · ses yolu rozetleri, kapağa binen Instrument Serif başlık, süreleri iki yanda konum çubuğu (imleç süresi balonu, toplam ⇄ kalan), ⟲10 · önceki · oynat · sonraki · 10⟳, Diğer akışlar (üzerine gelince ad yükselir, alt satır söner, yerine o oturumun konum çubuğu gelir; halka = yalnız o oturum). Kısayollar K/Boşluk · J/L · N/P · Esc. Denetimlerde "Medya oturumu: Yok / 1 / 3".

**Uygulamalar:** Açık · **Önerilen** (son ve sık kullanım; tekrarsız; sağ tık → gizle) · Sabitlenmiş · Tüm uygulamalar — **Kategori / Izgara / Liste** (sağ üstteki 3 simge; seçim hatırlanır). Liste ve ızgarada kenarda **A–Z harf rayı** (üzerine gel / sürükle), kategoride kategori rayı. Arama baş harf bulur: `hm`, `ytm`, `wb`. Sağ tık → "Kategoriyi değiştir…".

**Bölüm rayı (Genel):** uzun Genel bölümünde kaydırma çubuğunun hemen solunda ince çizgiler durur (ChatGPT'deki gibi). Her çizgi bir alt bölümdür; grup başları (Genel / Akış / Sistem) daha uzun, okunan bölüm koyu ve en uzun. Üstüne gelince tek satırlık etiket nereye gideceğini ve o ayarın değerini söyler; tıklayınca yumuşak kaydırmayla oraya gider. Klavye: raya Tab, ↑/↓ gez, ↵ git. Bileşen genel: `ui/ScrollRail.jsx`; bir öğeyi çapa yapmak için `{...railAnchor(ad, grup, değer)}`.

| Dene | Ne olur |
|---|---|
| Panel açıkken bir harf yaz | Uygulamalar sekmesine geçer, arama başlar. ↑/↓ gezer, ↵ pencerede açar, Shift+↵ telefonda açar |
| `Ctrl+1/2/3`, `Ctrl+Tab`, `←/→` | Sekme değiştirir |
| `Ctrl+Alt+O` | Paneli "genel kısayolla" açar (hep Uygulamalar sekmesi, arama odakta) |
| `Esc` | Önce aramayı temizler / ayrıntıdan geri döner, sonra paneli kapatır |
| Sağ tık (uygulama, kutucuk, tepsi simgesi, görev çubuğu düğmesi) | Bağlam menüsü |
| Sabitlenmiş kutucuğu sürükle ya da `Alt+←/→` | Sıralamayı değiştirir |
| Ses simgesinin üstüne gel / fare tekerleği / ok tuşları | Balon sürgü, ±5 |
| Wi-Fi ve Bluetooth'taki `›` ya da sağ tık; pil kartına tıkla | Panel içi ayrıntı, "‹ Geri" |
| Panele bir dosya ya da `.apk` sürükle | "Telefona gönder" katmanı → kuruldu / izin yok (dosya gönderildi + telefondaki yol) |
| Görev çubuğundaki telefon uygulamaları | Bağlıyken pencereyi açar/öne getirir; bağlı değilken **bekleyene** ekler (en çok 3; bağlanınca 2'şer açılır) |
| Alttaki **Pencere modu \| Masaüstü modu** | Masaüstü modu DeX masaüstünü açar; X'e basınca masaüstü kapanır, uygulamalar telefonda bekler, OpenDeX tepside kalır (ilk seferde Windows bildirimi) |
| `⋯` → OpenDeX'ten çık | Tepsi simgesi kaybolur; masaüstündeki OpenDeX simgesine çift tıkla ya da sabitli bir uygulamaya bas |

Sol üstteki **Prototip denetimleri** kutusu (üründe yok) bütün hâlleri tek tıkla gösterir: bağlı / bağlanıyor / bağlı değil / koptu, 5555 uyarısı, pil, sıcak telefon, medya, APK izni, açık/koyu tema, azaltılmış hareket ve "panel açık kalsın" (incelerken dışarı tıklayınca kapanmasın diye).

## Klasör yapısı

```
src/
  flyout/                 ← ÜRÜNE TAŞINACAK KISIM (frontend/src/flyout/)
    Flyout.jsx            kabuk: konum, aç/kapa, sekmeler, klavye + odak tuzağı, sağ tık, dosya bırakma, panel bildirimi
    FlyoutHeader.jsx      telefon + bağlantı satırı, 5555 uyarısı, telefon değiştirici, ⋯ menüsü
    FlyoutModeSwitch.jsx  alt şerit
    UnderlineTabs.jsx     DexTabs'ın ortak hâli (→ frontend/src/ui/UnderlineTabs.jsx)
    panes/                AppsPane · PhonePane · WindowPane · ConnectPane
    ui/                   AppGlyph (sahte simge) · controls (Segmented, Switch, Slider…) · Menu
    model.js (+ test)     saf kurallar: arama, ilk sekme (F3), bekleyen sınırı, hedef pencere…
    store.js              durum (prototipte sahte; üründe backend REST + olay akışı)
    icons.jsx             PcReturnIcon / PhoneSoundIcon (frontend'den birebir), OpenDeX işareti
  stage/                  ← YALNIZ PROTOTİP: sahte Windows masaüstü, görev çubuğu, pencereler, DeX masaüstü, denetimler
  mock/                   sahte uygulamalar, telefon, ağlar, parçalar
```

## Ürüne taşırken

- **Aynı yığın:** React 18, Tailwind 3, framer-motion, lucide-react, zustand, Manrope. Renk adları ve belirteçler `frontend/src/index.css` ile birebir; sınıflar değişmeden taşınır. Eklenen tek belirteçler: `--flyout`, `--flyout-card`, `--flyout-shadow`, `--warning-text`.
- **Metinler** düz Türkçe yazıldı; üründe `tt()` anahtarlarına dönüşür (çeviriler istenince — `docs/CEVIRI_MEMORY.md`).
- **`store.js` atılır,** yerine backend'den beslenen bir panel deposu gelir (şartname §14). Kalanlar olduğu gibi taşınır: `model.js` kuralları, sekme, arama ve son sekme hafızası.
- **`AppGlyph`** yerine gerçek `AppIcon` (telefondan gelen simge).
- **Tüm uygulamalar listesi** 37 uygulamayla düz liste; 150+ uygulama için sanal liste gerekir (şartname §5).
- Şartnameden tek bilinçli sapma: **Konum** bölmesindeki simgeler durum bildirdiği için *monitör / telefon*; `PcReturnIcon` eylem simgesi olarak "PC'ye geri al" menülerinde kullanılıyor.
