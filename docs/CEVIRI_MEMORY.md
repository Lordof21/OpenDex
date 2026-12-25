# Çeviri hafızası (CEVIRI_MEMORY)

> Yaşayan çalışma listesi: çeviri bekleyen anahtarlar ve çeviri turu akışı. Sürecin genel anlatımı: [TRANSLATING.md](TRANSLATING.md).

Arayüz metinleri 20 dilde (`frontend/src/locales/*.json`): **tr = kaynak**, **en = İngilizce**, 18 hedef dil (de, es, fr, hi, id, it, ja, ko, ku, nl, pl, pt-BR, ru, th, uk, vi, zh-CN, zh-TW).
Bu dosya "ne, nerede çeviri bekliyor" bilgisinin tek yeridir ve geliştirme sırasında 20 dili tek tek çevirmemek içindir.

## Kural

1. **Geliştirirken çeviri yapılmaz.** Yeni/değişen arayüz metni için yalnız Türkçe (+ İngilizce yer tutucu) yazılır; diğer 18 dil sonra, toplu ve ucuz modelle çevrilir.
2. Yeni anahtar: `t('grup.anahtar')` kullan, sözlüğe ekle (aşağıda). Diller İngilizce yer tutucuyla dolar; arayüz bozulmaz.
3. **Var olan bir anahtarın Türkçe metni değiştiyse** diğer dillerdeki çeviri eskir ve araç bunu göremez: aşağıdaki **"Metni değişenler"** tablosuna bir satır ekle.
4. Çeviri turunu **kullanıcı isteyince** yap. **"Commit yap" denince, commit'ten ÖNCE hatırlat:** "çeviri bekleyen X anahtar var, çevireyim mi?" (`npm run i18n:todo` + bu dosyadaki tablolar).

## Komutlar (`frontend/` içinde)

| Komut | Ne yapar |
|---|---|
| `npm run i18n:addkeys -- sozluk.json` | Yeni anahtarlar. Dosya: `{ "grup.anahtar": ["Türkçe", "English"] }`. tr'ye Türkçe, diğer dillere İngilizce yer tutucu yazar; anahtarı aynı grubun sonuna ekler, satır sonu (CRLF) korunur. |
| `npm run i18n:todo` | **Çeviri bekleyenler**: çoğu dilde değeri İngilizceyle birebir aynı kalmış anahtarlar. Listeyi ekrana basar ve `frontend/i18n-todo.json`'a yazar (`[{key, tr, en}]`, git'e girmez). |
| `npm run i18n:apply -- <dil> <dosya.json>` | `{ "anahtar": "çeviri" }` dosyasını o dile işler. Yer tutucuları (`{{ad}}`) denetler; yalnız hâlâ İngilizce yer tutucuda duran anahtarları değiştirir (çevrilmişe dokunmaz); işlenmediyse dosyaya yazmaz. |
| `npm run i18n:status` | Dil başına eksik / fazla / yer tutucu hatası özeti (testlerin kullandığı denetim). |

`todo`, bir anahtarı yalnız **dillerin yarısından fazlasında** İngilizceyle aynıysa "bekliyor" sayar: Computer, Standard, Status gibi birkaç dilde doğal olarak aynı kalan kelimeler bekleyen sayılmaz. Her dilde bilerek aynı kalan teknik metinler `scripts/i18n.mjs` içindeki `IDENTICAL_OK` listesindedir (WPA2/3, "Dynamic‑Fix").

## Çeviri turu (ucuz model: Haiku)

1. `npm run i18n:todo` → `frontend/i18n-todo.json`.
2. Her hedef dil için modele aşağıdaki istemi ver (dil adını değiştir), **çıktıyı `ceviri-<dil>.json`** olarak kaydet.
3. `npm run i18n:apply -- <dil> ceviri-<dil>.json` (18 dil için tekrar; yer tutucu hatası olan satırlar atlanıp listelenir, onları elle düzelt).
4. `npm run i18n:status` ve `npx vitest run` (dil testleri yer tutucu eşleşmesini de kontrol eder).
5. Bu dosyadaki **"Bekleyen çeviriler"** tablosunu temizle, **"Son çeviri turları"**na tarih ekle.

### Haiku istemi (şablon)

```
Aşağıdaki JSON, bir Android'i bilgisayara aktaran masaüstü uygulamasının (OpenDeX) arayüz metinleridir: [{key, tr, en}].
Her "en" metnini <DİL ADI> diline çevir. Kurallar:
- {{ad}} biçimindeki yer tutucuları (ör. {{count}}, {{app}}, {{port}}) AYNEN koru, çevirme, sayısını değiştirme.
- Kısa arayüz metni üslubu: düğme/etiket kısa, açıklama net. Resmî değil, doğal ve samimi ("sen" yerine hedef dilin arayüzlerde yaygın kipi).
- Ürün ve oyun adlarını (OpenDeX, DeX, PUBG, Genshin Impact, WPA2…) çevirme. Kısaltmalar (DPI, dp, USB, PIN) kalsın.
- Anlam için "tr" metnine de bak; "Layout" = ekran/tuş yerleşimi, "Close/Medium/Wide" = yoğunluk seçenekleri (yakın/orta/geniş), "Stream" = canlı görüntü akışı.
- ku = Kurmancî (Latin harfli Kürtçe), zh-TW = Geleneksel Çince, zh-CN = Basit Çince, pt-BR = Brezilya Portekizcesi.
Çıktı YALNIZ şu biçimde bir JSON nesnesi olsun (açıklama yok): { "<key>": "<çeviri>", ... }
```

## Bekleyen çeviriler (elle tutulan liste)

Geliştirirken buraya satır ekle; çeviri turundan sonra sil. (`npm run i18n:todo` aynı bilgiyi otomatik verir, bu tablo "neden/nerede" notu içindir.)

| Anahtar(lar) | Nerede (dosya / ekran) | Not |
|---|---|---|
| `devices.status_no_permission`, `devices.hint_no_permission` | Cihaz bağla (`devices/deviceText.js`) | 2026-12-23. Linux'ta adb "no permissions" durumu. Paket adı `android-sdk-platform-tools-common` çevrilmez. |
| `links.*@other` (4), `presence.lock_desc@other`, `settings.*@other` (3), `wintoast.*@other` (7) | Ayarlar › Güç ve cihaz ve kısayol menüleri | 2026-12-23. macOS ve Linux'ta, aynı adlı "Windows" metninin yerine okunur; çeviride "Windows" geçmemeli. |
| `overlay.sifreyi_telefonda_gir`, `overlay.telefon_kilitli_baslik`, `overlay.telefon_kilitli_aciklama` | Pencere katmanları (`canvas-overlays/`) | 2026-12-23. Uygulama kilidi ve telefonun ekran kilidi. |
| `hub.*` (20) | Pencere Hub'ı (`window/titlebar/HubPanel.jsx`) | 2026-12-23. Simgelerin altındaki KISA adlar: en çok ~10 harf, tam ad ipucunda. `hub.ne_*`: ayarın ne işe yaradığı, tek satır (~50 harf). |
| `capture.canli`, `capture.dondur` | Alan seçimi çubuğu (`window/CaptureLayer.jsx`) | 2026-12-24. Görüntü kipinde donmuş kare ile canlı arasında geçiş; sondaki tuş adı Boşluk. |
| `pair.*`, `settings.auto_connect*` (56) | Cihaz bağla penceresi (`wireless/QrPairing.jsx`), açılış ekranı, Ayarlar › Güç ve cihaz | 2026-12-24. Telefondaki menü adları (Geliştirici seçenekleri › Kablosuz hata ayıklama) o dilin Android'indeki gibi yazılmalı. |
| `closing.*`, `shell.*`, `keys.*`, `open.*`, `setup.all_good`, `setup.wireless*`, `setup.first_app`, `settings.language*`, `settings.interface_size*`, `settings.advanced*`, `settings.basic_*` ve tekler (71) | Çarpı sorusu, tepsi menüsü, F1 listesi, ilk bağlantı ekranı, Temel ayarlar | 2026-12-24. `shell.*` sistem menüsünde görünür: kısa. |
| `notify_apps.*`, `settings.notifications*`, `wintoast.mute_app`, `devices.reason_no_wifi_way`, `devices.error_lost_wifi` (27) | Ayarlar › Bildirimler, Windows bildiriminin "..." menüsü, Cihaz Merkezi | 2026-12-25. `*_short`: satırdaki üçlü düğmede, en çok ~9 harf. |
| `pad.mirrored`, `pad.mirrored_detail` (2, `--phone`) | Telefon uygulaması, pad ekranı | 2026-12-25. Pad, OpenDeX'in telefon yansıtmasından fareyle sürülünce çıkan kısa not. |
| `welcome.scan`, `welcome.lead`, `welcome.step1`-`step3`, `welcome.safe`, `welcome.again`, `welcome.asking_how`, `welcome.way`, `welcome.usb_step1`, `welcome.usb_step3`, `welcome.usb_wait`, `language.*`, `scan.*` (19, `--phone`) | Telefon uygulaması, PC ekleme ekranı ve QR okuyucu | 2026-12-25. Tırnak içindeki menü adı masaüstündeki gibi yazılmalı. |

## Metni değişenler (çeviri eskidi, otomatik bulunamaz)

Var olan anahtarın **Türkçe metni değiştiğinde** ekle; çeviri turunda o anahtarı elle `ceviri-<dil>.json`'a koy (apply yalnız yer tutucudakilere dokunur — çevrilmiş satırı değiştirmek için önce `locales/<dil>.json`'da değeri `en` metnine eşitle).

| Anahtar | Eski → yeni (özet) | Tarih |
|---|---|---|
| `settings.ozel_dpi_icerik_yogunlugu`, `settings.ekrandaki_metin_ikon_ve_icerik`, `settings.mantiksal_dp_alan_pazarligi_target_dp`, `settings.android_e_iletilen_mantiksal_calisma`, `settings.fiziksel_1_1_subpixel_esleme_pixel`, `common.varsayilan_flex_dp_kilidi`, `taskbar.flex_dp_kilidi`, `settings.stealth_dp_telefonda_acik_uygulamayi`, `settings.telefona_aktarirken_on_inis`, `taskbar.dinamik_dp_kapali`, `taskbar.dinamik_dp_ac`, `taskbar.dinamik_dp_taslak_sabit`, `window.dinamik_dp`, `state.py_backend_java_build_py_ile`, `taskbar.telefon_yardimcisi_guncel_degil_ikisi` | Ayar adları mekanizma yerine sonucu söylüyor (Dinamik DP → İçeriği sığdır, Flex DP kilidi → yazı boyutu kilidi …); `build.py` metinleri → "OpenDeX'i en son sürüme güncelle" | 2026-12-24 |
| `setup.title`, `setup.lead` | "Kurulum ve tanı" → "Kuruluma bakış" | 2026-12-24 |
| Telefon uygulaması (`mobile/src/locales`): `gesture.adjust_volume`, `gesture.adjust_video`, `gesture.adjust_source`, `gesture.adjust_source_does`, `gesture.adjust_tap`, `gesture.adjust_tap_does` | Ses/video ayarı tek parmakla da yapılıyor; ada basılı tutunca kaynaklar listeleniyor; dokunma ya da kenardan kaydırma kapatıyor, artık tıklamıyor | 2026-12-25 |
| Telefon uygulaması, `values-*/strings.xml`: `opendex_session`, `opendex_session_on`, `opendex_disconnect`, `opendex_disconnecting` | Oturumun canlı bildirimi (18 dilde şimdilik İngilizce) | 2026-12-25 |
| Telefon uygulaması: `home.*` (3) | Ana ekrana ekle | 2026-12-25 |
| Telefon uygulaması: `gesture.bar_hold`, `gesture.bar_hold_does` | Sekmeye basılı tutunca içindekilerin listesi | 2026-12-25 |
| Telefon uygulaması: `welcome.title` | Bağlı değilken açılan ekran yeniden yazıldı ("Telefonunu PC'ne bağla") | 2026-12-25 |

## Son çeviri turları

| Tarih | Kapsam | Yöntem |
|---|---|---|
| 2026-10-16 | 222 anahtar × 18 dil: tuş düzeni (keymapper.*), kilit/aktarım örtüleri (overlay.*), otomatik yoğunluk (taskbar.oto_*), kablosuz doğrulama hatası, ortak kısa metinler | Sonnet 5.5 (elle, dil dil); sonraki turlar için Haiku önerilir |
| 2026-10-25 | 57 anahtar × 18 dil (1026 metin): çoklu uygulama sesi (audio_focus.*, 41) + tuş düzenleyici "Oyna" / paneller / tuş tanı ve Ctrl+G bildirimleri (keymapper.*, window.tus_duzeni_*, 16); `i18n:todo` boş | Sonnet 5.5 (elle, dil dil; yer tutucular betikle doğrulandı) |
| 2026-10-28 | 88 anahtar × 18 dil (1584 metin): Telefon Yükü paneli (telemetry.*, 40), arama içi seçenek eşleşmesi (settings.eslesen_secenekler), uygulama çekmecesi (launcher.*, 50); metni değişen 2 telemetry anahtarı yeniden çevrildi; `i18n:todo` boş | Haiku (dil başına bir ajan, paralel; yer tutucular `i18n:apply` ile doğrulandı) |
| 2026-10-30 | 117 anahtar × 18 dil (2106 metin): Telefon ayarları (footprint.*, 81) + Telefon Yükü akış paneli: telefonun işi / ağın işi / sıkıştırma / grafik seçici (telemetry.akis_*, telemetry.grafik_ikisi_aria, 36); kullanılmayan 7 telemetry anahtarı silindi; `i18n:todo` boş | Haiku (tek ajan, 18 dil sırayla — önbellekten yararlanmak için dil başına ajan açılmadı; yer tutucular `i18n:apply` ile doğrulandı) |
| 2026-10-30 | 22 anahtar × 18 dil (396 metin): Telefon Yükü paneli etkileşimi — yakınlaştırma, tepe/ortalama, kopyala, seyir, bulgu kanıtı (telemetry.*); kullanılmayan 4 telemetry anahtarı silindi; `i18n:todo` boş | Sonnet 5.5 (elle, dil dil; kullanıcı isteğiyle Haiku durdurulup elle yapıldı; yer tutucular `i18n:apply` ile doğrulandı) |
| 2026-11-05 | 1 anahtar × 18 dil: Telefon Yükü olay listesi vurgusu (telemetry.olay_odak_ozet); `i18n:todo` boş | Sonnet 5.5 (elle, dil dil; yer tutucular testle doğrulandı) |
| 2026-11-11 | 9 anahtar × 18 dil (162 metin): ön-iniş Otomatik / Açık / Kapalı (common.on_inis, window.telefona_aktarim, settings.*on_inis*, settings.her_aktarimda, settings.tek_adim, taskbar.on_inis_bu_pencere); `i18n:todo` boş | Sonnet 5.5 (elle, dil dil; yer tutucu yok, `i18n:apply` ile işlendi) |
| 2026-11-15 | 41 anahtar × 18 dil (738 metin): açılışta "adb gerekli" kurulum akışı (startup.adb_*, 36), Hub ölçek/başlık düğmeleri (window.olcek/uzat/kirp/baslik), eşleme kodu hane etiketi (wireless.kod_hanesi); `i18n:todo` boş | Sonnet 5.5 (elle, dil dil; yer tutucular betikle doğrulandı, `i18n:apply` ile işlendi) |
| 2026-12-11 | 377 anahtar × 18 dil (6786 metin): tepsi paneli, Windows bağlantıları, güncellemeler, 5555 güvenliği, kodlu hatalar, kurulum/tanı, pano, ekran görüntüsü, video kaydı; metni değişen 1 anahtar yeniden çevrildi; `i18n:todo` boş | Sonnet 5.5 (elle, dil dil; yer tutucular `i18n:apply` ile doğrulandı) |
| 2026-12-18 | 34 anahtar × 18 dil (612 metin): Windows bildirimleri (wintoast.*, 17), Windows aramasında telefon uygulamaları (links.search_*), 2,4 GHz hotspot uyarısı (wireless.hotspot_band_*, errors.hotspot_settings_failed), arama hataları (errors.call_*), 120 Hz ekran notu; `i18n:todo` boş | Sonnet 5.5 (elle, dil dil; yer tutucular betikle ve `i18n:apply` ile doğrulandı) |
| 2026-12-20 | 33 anahtar × 18 dil (594 metin): bağlantıyı PC'de aç (links.*, errors.bad_url…clipboard_no_link), Dinamik DP (taskbar.dinamik_dp_*), pano 3 şık Kapalı/Otomatik/Bağlantı öner (clipboard.off/links*, clipboard.from_phone_app); metni değişen 4 anahtar yeniden çevrildi (wifisafety.risk_body, risk_body_safe, tooltip_5555, clipboard.manual_hint); `i18n:todo` boş; sonradan kullanılmayan 3 anahtar silindi (taskbar.dinamik_dp_acik, clipboard.waiting, clipboard.links_waiting) | Sonnet 5.5 (elle, dil dil; yer tutucular betikle ve `i18n:apply` ile doğrulandı) |
| 2026-12-20 | 2 anahtar × 18 dil (36 metin): pano satırındaki iki bağlantı düğmesinin ipucu (links.pano_pc_de_ac_ipucu yeni; links.telefonda_ac_ipucu metni değişti: "Panodaki bağlantıyı…" → "Bilgisayar panosundaki bağlantıyı…"); `i18n:todo` boş | Sonnet 5.5 (elle, dil dil; yer tutucu yok) |

## Notlar

- Çeviriler yapay zekâ üretimidir, ana dili konuşan biri gözden geçirmedi (RTL diller ertelendi).
- Yeni anahtar eklerken backend'den dönen metni arayüze **koyma**: backend Türkçe sabit metin döndürürse diğer dillerde Türkçe görünür. Backend `code` döndürsün, arayüz `t()` ile çevirsin (örnek: `POST /api/device/tcpip` → `code: unverified|no_device|failed`, `useDeviceHub.wirelessErrorText`).
- Düzenleyicilerde JSON dosyaları **CRLF** (Windows). Araçlar satır sonunu korur; elle kaydederken değiştirme.
| 2026-12-25 | 131 anahtar × 18 dil masaüstünde (`companion.*`, `reply.*`, `errors.*`'ın yanıt kısmı, `shell.remote_*`), 262 anahtar × 18 dil telefonda (`--phone`), 25 yazı × 18 dil Android'in kendi gösterdikleri (`values-*/strings.xml`) | Opus 5.6 (elle, dil dil; yer tutucular ve sıra betikle denetlendi) |

## 2026-12-25: uygulamanın şifreli hattı (24 anahtar, tr+en yazıldı)

`devices.way_title`, `devices.way_app`, `devices.way_app_desc`, `devices.way_paired`, `devices.way_paired_desc`, `devices.way_plain`, `devices.way_plain_desc`, `devices.foot_usb_app`, `devices.toast_on_app`, `devices.busy_switch_app`, `devices.app_failed`, `devices.app_missing`, `devices.app_old`, `devices.app_silent`, `devices.app_open_it`, `devices.app_needs_cable`, `pair.tab_app`, `pair.app_step_cable`, `pair.app_on`, `pair.app_ready`, `pair.app_scan`, `pair.app_scan_help`, `pair.app_added`, `pair.net_hotspot_app`

Telefon (`values-*/strings.xml`): `opendex_line`, `opendex_line_on`

Telefon (`mobile/src/locales`, 18 dilde eski yeri söylüyor): `welcome.step2`, `scan.other`
