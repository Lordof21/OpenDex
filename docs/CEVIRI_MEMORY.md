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
| `common.bilinmeyen_hata`, `common.gizli_bildirim` | Hata mesajları; gizlilik açıkken bildirim kartı | 2026-12-27 |
| `files.silindi`, `kesildi`, `silinemedi_neden`, `dosya_adet`, `hata_adet`, `is_telefona`, `is_bilgisayara`, `hiz`, `sure_sn`, `sure_dk`, `sure_dk_sn`, `sure_sa`, `sure_sa_dk` | Dosyalar: aktarım satırı, süre ve hız | 2026-12-27; `is_*` içindeki `{{verb}}` = `files.silindi`/`kesildi` gibi fiil |
| `window.calisma_alanindan_cikarilamadi`, `desktop.yerlesim_kaydedilemedi`, `state.telefon_isindi`, `state.ayar_degismedi` | Kısa hata mesajları | 2026-12-27 |
| `errors.notification_action_failed`, `errors.button_needs_unlock`, `errors.notification_not_found` | Bildirim düğmesi basılamayınca | 2026-12-27 |

## Metni değişenler (çeviri eskidi, otomatik bulunamaz)

Var olan anahtarın **Türkçe metni değiştiğinde** ekle; çeviri turunda o anahtarı elle `ceviri-<dil>.json`'a koy (apply yalnız yer tutucudakilere dokunur — çevrilmiş satırı değiştirmek için önce `locales/<dil>.json`'da değeri `en` metnine eşitle).

| Anahtar | Eski → yeni (özet) | Tarih |
|---|---|---|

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
| 2026-12-25 | 131 anahtar × 18 dil masaüstünde (`companion.*`, `reply.*`, `errors.*`'ın yanıt kısmı, `shell.remote_*`), 262 anahtar × 18 dil telefonda (`--phone`), 25 yazı × 18 dil Android'in kendi gösterdikleri (`values-*/strings.xml`) | Opus 5.6 (elle, dil dil; yer tutucular ve sıra betikle denetlendi) |
| 2026-12-25 | 261 anahtar × 18 dil masaüstünde, 51 anahtar × 18 dil telefonda (metni değişenler dahil), 6 Android yazısı × 18 dil: kurulum ve eşleşme, kapatma/başlatma, bildirim seçimi, şifreli hat, sayı yazarak eşleşme, pad hareketleri, büyütme; bekleyen kalmadı | Opus 5.6 (elle, dil dil; yer tutucular betikle doğrulandı) |
| 2026-12-25 | 4 anahtar × 18 dil masaüstünde (footprint.three_fingers_*), 9 anahtar × 18 dil telefonda (gesture.unknown, lesson.*); bekleyen kalmadı | Opus 5.6 (elle, dil dil; yer tutucular betikle doğrulandı) |
| 2026-12-26 | 4 anahtar × 18 dil masaüstünde (`*@other`: Mac/Linux'ta açılış), 7 anahtar × 18 dil telefonda (izin, kilit, güvenlik duvarı, PC ekranı); macOS ayar adları o dilin sistemindeki gibi, Kurmancî'de İngilizce (macOS'ta Kürtçe yok); bekleyen kalmadı | Opus 5.6 (elle, dil dil) |
| 2026-12-26 | 13 anahtar × 18 dil masaüstünde (kayıtlı cihazın bağlantı türü, `pair.added_*`, metni değişen `pair.app_scan_help`), 2 anahtar ve 1 Android yazısı × 18 dil telefonda (PC çağırınca bağlanma); bekleyen kalmadı | Opus 5.6 (elle, dil dil) |
| 2026-12-27 | 50 anahtar × 18 dil masaüstünde (`pad.*`: oyun kolu; `keymapper.*`: yeni düzenleyici), 1 anahtar × 18 dil telefonda (`live.controls`); yeni düzenleyiciyle kullanılmaz kalan `keymapper.*` anahtarları silindi; bekleyen kalmadı | Opus 5.6 (elle, dil dil; yer tutucular `i18n:apply` ile doğrulandı) |
| 2026-12-27 | 29 anahtar × 18 dil masaüstünde (`panel.*`, `guard.*`, `devices.remote_*`, 3 `keymapper.*`), 5 anahtar × 18 dil telefonda (`quick.on_both/where`, `live.behind*`, `reason.route_failed`); bekleyen kalmadı | Opus 5.6 (elle, dil dil; yer tutucular betikle doğrulandı) |

## Notlar

- Çeviriler yapay zekâ üretimidir, ana dili konuşan biri gözden geçirmedi (RTL diller ertelendi).
- Yeni anahtar eklerken backend'den dönen metni arayüze **koyma**: backend Türkçe sabit metin döndürürse diğer dillerde Türkçe görünür. Backend `code` döndürsün, arayüz `t()` ile çevirsin (örnek: `POST /api/device/tcpip` → `code: unverified|no_device|failed`, `useDeviceHub.wirelessErrorText`).
- Düzenleyicilerde JSON dosyaları **CRLF** (Windows). Araçlar satır sonunu korur; elle kaydederken değiştirme.
