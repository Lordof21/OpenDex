# Güvenlik, "tek yerden yönetim" ve sadeleştirme — uygulama planı

> **Tarih:** 2026-12-10 · Kaynak: [GUVENLIK_VE_SADELESTIRME_RAPORU.md](GUVENLIK_VE_SADELESTIRME_RAPORU.md)
> Rapordaki her madde, uygulanmadan önce koda karşı yeniden doğrulandı. Commit yok; telefonda ve paketli uygulamada deneme kullanıcıda.

## İlkeler

- Yeni katman, kayıt çatısı, soyut temel sınıf **yok**. Bir yardımcı yalnız en az üç gerçek kullanım yerini kısaltıyorsa eklenir.
- Davranış değiştiren her maddeye test.
- Yeni arayüz metni yalnız **tr + en**; diğer 18 dile İngilizce yer tutucu.

## Doğrulamada değişenler

| Rapor | Bugünkü durum |
|---|---|
| G4 (görev numarası iki kural) | Önceki işte kapandı: her yerde `_numeric_id`. Yapılacak bir şey yok. |
| G6 (tırnaklama) | Açık yok. Şüphelenilen derin bağlantı satırı da temiz (`_URL_RE` tek tırnağa izin vermiyor). Yalnız 4 `am` satırına `shlex.quote`. |
| §5 `app_continuity.py` | Önceki işte silindi. |
| D2 | Uçların üçünü de arayüz ve testler çağırmıyor → silinecek. |
| §4 "700-900 satır" | İyimser. Ölçülen gerçekçi hedef **200-300 net satır**; gerisi aşağıda gerekçesiyle atlanıyor. |

## Aşamalar

### A. Hızlı düzeltmeler
| Madde | Değişiklik |
|---|---|
| G2 | Medya günlüğüne başlık/sanatçı yerine uzunluk |
| G3 | `/media/status?package=` → `PackageName` |
| G6 | 4 satırda `shlex.quote` |
| D2 | `/diagnostics/test/*` silinir |
| §5 | Kullanılmayan ağ parmak izi silinir; SECURITY_MODEL'deki "dışarı bağlantı kurmaz" cümlesi düzeltilir |

### B. Arka uç kimliği
| Madde | Değişiklik |
|---|---|
| G1 | `GET /api/auth/challenge?nonce=` → `HMAC-SHA256(anahtar, sabit önek + nonce)`. Masaüstünde arayüz, anahtarı **göndermeden önce** cevabı doğrular (WebCrypto, tek yer: `apiToken.js`). Tutmazsa anahtar hiç gönderilmez, açılış ekranı nedenini söyler. Yeni Rust bağımlılığı yok. |
| G1 (kapanış) | Kabuk, başlattığı arka uç çoktan ölmüşse porta anahtarlı kapatma isteği göndermez |
| G5 | `/adb/locate` kabuk anahtarı ister (dosya seçici zaten yalnız masaüstünde var) |
| G7 | `withGlobalTauri: false`; sidecar başlatma izni yalnız ana pencereye |
| T6 | `sidecar.rs` içinde port tek sabit |

### C. Servis yaşam döngüsü (D1)
Asıl hata: "bağlantıyı kes" adımları korumasız sırayla çalışıyor; biri hata verirse sonrakiler hiç çalışmıyor.
Çözüm: tek bir `_step(ad, iş, süre)`; dört yol da (kes, başarısız bağlanma, geçiş, kapanış) onu kullanır. İzleyici servisler tek listede.
Sıralar bilerek farklı olduğu için **kayıt çatısı kurulmuyor**.

### D. Hata metinleri (T1)
- Arka uç `detail` (Türkçe, günlük ve yedek) yanında `code` döndürür; tek bir `ApiProblem` istisnası.
- Arayüz kodu **tek yerde** (`api.js`) kendi diline çevirir; bilinmeyen kodda sunucu metni kalır.
- Kapsam: kullanıcıya görünen hatalar (cihaz, pencere, eşleştirme, Wi-Fi, dosya yöneticisi kodları). Programcı hataları (eksik alan vb.) çevrilmez.

### E. Ortak parçalar
| Madde | Değişiklik |
|---|---|
| D3 | Pencere gizlenince parmağı kaldırma: tek hook, üç yüzey. Hub'ın Esc'si ortak sıraya girer |
| §4 | `useDismiss` (aynı kalıbı taşıyan katmanlar); üç kira modülünün birleştirme döngüsü tek sınıfta; elle yazılmış 11 "cihaz var mı" kontrolü `RequireDevice` |
| T2 | Yerleşik uygulama listesi yalnız `appRegistry.js` |
| T3 | `lib/isTauri.js` |
| T4 | DPI sınırları tek dosyada, adlarıyla |
| T5 | Sapan varsayılan düzeltilir; arayüz varsayılanlarını şemayla karşılaştıran test (yeni yükleme durumu eklemeden) |

## Bilerek yapılmayanlar

| Ne | Neden |
|---|---|
| `clamp`, `localStorage`, pano yardımcıları | Satır kazancı sıfıra yakın; her kullanımın yedek davranışı farklı |
| `patchWindow` / `patchTask` (51 yer) | Büyük mekanik değişiklik, davranış kazancı yok |
| Ayar kiralarına ortak temel sınıf | Yalnız birleştirme döngüsü aynı; geri yükleme mantıkları farklı |
| T5'in tam hali (varsayılanlar sunucudan) | Ayar ekranına yükleme durumu eklemek, çözdüğü sorundan büyük |

## Doğrulama
Her aşamadan sonra ilgili testler; sonunda tam `pytest`, tam `vitest`, `npm run build`, `cargo check`, üretilen API belgeleri.

## Sonuç (2026-12-10)

A-E aşamalarının hepsi uygulandı. Commit yapılmadı.

| Denetim | Sonuç |
|---|---|
| Arka uç testleri | 3012 geçti, 88 atlandı |
| Arayüz testleri | 218 dosya, 3064 geçti |
| `npm run build`, `cargo check` | Başarılı |
| API belgeleri, rota listesi | Yeniden üretildi |

### Plandan sapanlar
- D2: uçların **testi vardı** (`test_diagnostics.py`); uçlarla birlikte silindi. Plandaki "testler de çağırmıyor" yanlıştı.
- G7: sidecar başlatma izni ana pencereye taşınmadı, **tamamen kaldırıldı** (Rust tarafı bu izne bağlı değil; arayüz program çalıştırmıyor).
- 11 "cihaz var mı" kontrolü `RequireDevice`'a çevrilmedi (üç farklı şeye bakıyorlar); hata tek yerden üretiliyor: `no_device()`.
- Birleştirme döngüsü üç değil **dört** serviste aynıydı (`app_audio` dahil).
- Kapanışta daemon durdurulmaması bilinçli bırakıldı: 5 dakika boşta kalınca kendisi çıkıyor.

### Satır (yalnız bu iş; test, çeviri, belge hariç)
+472 / −668 = **net −196**. Bunun 149 satırı silinen tanı uçları; geri kalan her şey toplamda −47: ortak parçaların kazancını yeni güvenlik ve çeviri kodu büyük ölçüde geri aldı.

### Elle denenmesi gerekenler (paketli uygulama)
1. Uygulama açılıyor ve arka ucu başlatıyor (sidecar izni kaldırıldı, `withGlobalTauri` kapandı).
2. 8710'u başka bir program tutarken açılışta uyarı çıkıyor.
3. "adb dosyası seç" çalışıyor.
4. PiP ve ayrı pencereler açılıyor, kapanıyor, taşınıyor.
5. Dili İngilizce yapıp bir hata üretmek (ör. telefonu çekip pencere açmak).
6. Workspace'te bir tuşa/fareye basılıyken Alt+Tab: parmak telefonda takılı kalmıyor.
7. Menüler: Esc ve dışarı tıklama (cihaz menüsü, başlatıcı menüsü, dosya menüsü, ses düğmesi, pencere Hub'ı).

### Kapsam dışında kalan
Arka ucun açılış adımı ve bildirim olaylarıyla gönderdiği metinler, ayrıca aktarım / geri alma sırasında üretilen birkaç `RuntimeError` cümlesi hâlâ yalnız Türkçe. Kanıt yalnız anahtar ilk alınırken (ve 401 sonrasında) istenir; arka uç çalışma sırasında ölüp portu başkası alırsa yakalanmaz.
