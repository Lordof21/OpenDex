> **Language note:** Turkish (translation is on the [roadmap](../ROADMAP.md)). Why small text looks soft and shimmers on the PC, what others do, and whether a 1:1 window can look better.

# 1:1 oranında daha iyi yazı görüntüsü

İncelenen kod: `main` @ `bae3a8c` · **Ürün kodu değiştirilmedi.** Betikler: [`text_quality/`](text_quality/)

## Kısa cevap

**Evet, verilebilir; yolu keskinleştirme değil üst örnekleme.** Telefon pencereyi 2 kat çözünürlük ve 2 kat DPI ile çizer (yerleşim aynı kalır), PC ekrandaki 1:1 boyuta küçültür. Ekran piksel sayısı değişmez; her ekran pikseli dört kaynak pikselinden hesaplanır.

## Neden yumuşak görünüyor ve "cıvıtıyor"?

1. **Piksel sayısı.** 16" 1080p dizüstü ~137 ppi'dir; telefon ekranları genellikle 400 ppi civarı. Aynı harf PC'de her eksende kabaca yarısından az pikselle çizilir. Bu fiziksel sınır yazılımla aşılamaz (genel bilgi).
2. **Android yazıyı gri tonlu kenar yumuşatmayla çizer**, Windows'un ClearType'ı gibi alt piksel kullanmaz ([Bjango](https://bjango.com/articles/subpixeltext/)). Yan yana Windows yazısından yumuşak görünmesi beklenir.
3. **Küçük ızgarada harf yerleşimi.** 1x'te harf aralıkları piksele yuvarlanır; testte "bugün 1:1" satırlarında düzensiz aralık görülüyor.
4. **4:2:0 renk.** Renk bilgisi yarı çözünürlükte taşınır; renkli ince yazıda saçak yapar.
5. **Varsayılan keskinleştirme ("adaptive").** Kenar kontrastını 1,36 kata çıkarıyor, renkli yazıyı koyulaştırıyor, hale üretiyor ve kayan yazıda titreme ölçüsünü 6,6'dan 9,1'e yükseltiyor. "Daha net" hissi gerçek ayrıntıdan değil kontrasttan geliyor.

## Ölçümler

600×600 sayfa; headless Chromium çizimi; H.265 (x265) ve H.264 (x264). "İdeal": 4 kat çizilip kutu filtreyle küçültülmüş hâli.

![gerçek boyut](text_quality/1_gercek_boyut.png)

*Büyütmesiz. Karar buna bakarak verilmeli; fark gerçek boyutta incedir.*

![bugün ve 2x](text_quality/2_bugun_vs_2x.png)

*6 kat büyütülmüş: ideal / bugün (filtre kapalı) / telefon 2x.*

![filtre ve küçültme](text_quality/3_filtre_ve_kucultme.png)

### Kayıp nerede? (1x kaynağın kendisine göre)

| Aşama | Parlaklık PSNR | Renkli yazıda renk hatası (0–255) |
|---|---|---|
| Yalnız 4:2:0 (kodlayıcı yok) | 51,7 dB | 15,5 |
| + H.265, 2 Mbps tavan (1,2 kullanıldı) | 49,1 dB | 15,8 |
| + H.265, 8 Mbps tavan (2,9 kullanıldı) | 51,4 dB | 15,5 |
| + H.265, 32 Mbps tavan (3,0 kullanıldı) | 51,4 dB | 15,5 |

H.264 neredeyse aynı (51,3 dB; 15,6). **Bu içerikte bitrate'i artırmak bir şey kazandırmıyor**; kodlayıcı kaybı çok küçük, renk kaybı 4:2:0'dan geliyor. Telefonun donanım kodlayıcısı x265'ten farklı davranabilir.

### Seçenekler (ideale göre)

| Ne gösteriliyor | PSNR | Kenar (1,00 = ideal) | Hale % |
|---|---|---|---|
| 1:1, filtre kapalı | 22,6 dB | 0,99 | 0,4 |
| 1:1, adaptive (bugünkü varsayılan) | 20,5 | 1,36 | 3,2 |
| 1:1, ultra | 18,3 | 1,61 | 4,3 |
| 1:1, CAS 0,5 | 22,1 | 1,11 | 1,6 |
| 1:1, yalnız parlaklık + hale kırpma | 22,1 | 1,05 | 0,6 |
| 1,5x, lanczos | 29,6 | 1,03 | 0,4 |
| 2x, bilinear | 30,8 | 0,80 | 0,0 |
| 2x, lanczos | 35,7 | 1,07 | 0,5 |
| 2x, uygulamanın `sharpPresenter`'ı, bugünkü hali, keskinlik 0 / 0,35 | 29,2 / 33,1 | 0,70 / 0,82 | 0,0 |
| **2x, `sharpPresenter` düzeltilmiş, keskinlik 0** | **40,1** | **1,00** | **0,2** |
| 2x, `sharpPresenter` düzeltilmiş, keskinlik 0,35 | 32,7 | 1,22 | 2,3 |

**Bu tabloyu okurken dikkat:** ideal de "büyük çiz, küçült" yöntemiyle üretildiği için PSNR üst örneklemeyi ve özellikle kutu filtreyi kayırır. 22 → 40 dB'yi "bu kadar kat daha iyi" diye okumayın. Güvenilir olan: görseller, kenar/hale sütunları ve 1x seçeneklerinin kendi aralarındaki sıralaması. 1:1'de denenen hiçbir keskinleştirici ideale yaklaşmadı; gelmeyen ayrıntıyı üretemiyor. Kaybolan **renk** için durum farklı (aşağıdaki ek).

![uygulamanın küçültücüsü](text_quality/4_uygulamanin_kucultucusu.png)

## Profesyoneller nasıl çözüyor?

| Ürün / teknoloji | Bulunan | Güven |
|---|---|---|
| Microsoft RDP | AVC444: 4:2:0 donanımıyla 4:4:4 kalitesinde yazı ([Microsoft](https://techcommunity.microsoft.com/t5/microsoft-security-and/remote-desktop-protocol-rdp-10-avc-h-264-improvements-in-windows/ba-p/249588)); yazı ve video bölgeleri ayrı kodlanabiliyor ([Azure belgesi](https://learn.microsoft.com/en-us/azure/virtual-desktop/graphics-encoding)) | Microsoft sayfaları açılamadı; yöntem FreeRDP kaynağından doğrulandı (aşağıda) |
| Windows Phone Link | Uygulamayı daha geniş yerleşimle yeniden açıp onu yayınlıyor ([Windows Latest](https://www.windowslatest.com/2026/01/07/windows-11s-almost-full-screen-android-apps-mirroring-now-available-for-everyone-via-phone-link-app-with-supported-phones/)) | Arama özeti; codec/ölçekleme belgesi bulunamadı |
| Apple iPhone Mirroring | Teknik belge bulunamadı; bir inceleme görüntüyü "biraz bulanık" diye anlatıyor ([Tom's Guide](https://www.tomsguide.com/computing/how-to-mirror-your-iphone-to-mac-with-ios-18-and-macos-sequoia)) | Zayıf |
| Huawei / Xiaomi | Yalnız özellik tanıtımı; sıkıştırma bilgisi yok | Bilinmiyor |
| Sunshine / Moonlight | 4:4:4 deneysel ve Windows sunucuda; Android istemcide yok ([tartışma](https://github.com/orgs/LizardByte/discussions/220)) | Arama özeti |

Yani "devlerin gizli sıkıştırması" hakkında doğrulanabilir bir bilgi bulamadım. RDP'nin avantajı çizimi kendisinin kontrol etmesi; Android'de video kodlayıcısının zorunlu desteği yalnız 4:2:0, o yüzden uygulanabilir yol 2x üst örneklemedir.

## Önceki raporda gözle görülür bir sonuç var mıydı?

**Hayır.** O çalışmada kod değiştirilmedi; maddeleri de görüntü netliğiyle değil gecikme ve CPU ile ilgiliydi. Uygulansalar hissedilebilecek olanlar dosya aktarımı sırasındaki gecikme ve (çok az) pencere açılışıdır.

## Kod değiştirmeden deneme (telefonda)

1. Uzun kenarı ekranda en fazla ~640 piksel olan küçük bir pencere açın (varsayılan `max_size = 1280` 2 katını kesmesin).
2. Pencere ayarlarında **özel çözünürlük** olarak görüntü alanının tam 2 katını girin.
3. Özel DPI'ı 2 katına alın (ayar 340'ta sınırlı; daha yükseği gerekiyorsa yazı biraz küçük görünür).
4. Keskinleştirmeyi **kapalı** yapın ve eski halle yan yana bakın.

Bu adımları cihazda denemedim. Bugünkü küçültücüyle sonuç, aşağıdaki A düzeltmesine göre daha yumuşak olur.

## Gerekli değişiklikler (uygulanmadı)

**A. Tam 2x'te küçültücü bulanıklaştırmasın** (`frontend/src/media/sharpPresenter.js`; bu satır 2x karede denendi: 29,2 → 40,1 dB, kenar 0,70 → 1,00):

```glsl
// bir çıkış pikseli tam bir texel'e denk geliyorsa (tam 2x, 4x) kaydırma yok; diğer oranlar bugünkü gibi
vec2 d = mix(vec2(0.0), foot * 0.25, step(vec2(1.001), foot)) / level;
```

**B. Sığan pencerelerde 2x iste** (`windowMath/fitBox.js`, `targetDisplaySizeForMode` sonu; çalıştırılmadı):

```js
target.dpi = dpiForMode(/* mevcut çağrı: 1x boyuttan */);
if (isDynamicFitMode(resolutionMode) && target.w * target.h * 4 <= FIT_MAX_AREA && target.dpi * 2 <= MAX_DPI) {
  target = { w: target.w * 2, h: target.h * 2, dpi: target.dpi * 2 };
}
return target;
```

Birlikte bakılması gerekenler: `max_size` (1280) bu pencerelerde yükseltilmeli, yoksa kesirli ölçek oluşur; `FIT_SUPERSAMPLE` yorumunda bunun daha önce "kodlayıcı şişmesi, QP sıçraması, bilinear titremesi" yüzünden 1,0'a çekildiği yazıyor. Bilinear kısmı testle uyumlu (2x bilinear yumuşak); diğer ikisi cihazda izlenmeli. Kullanıcıya açılıp kapanan bir "Net yazı (2x)" ayarı olması en güvenlisi. Workspace görevleri bu değişikliğin dışında.

**C. Keskinleştirme varsayılanı:** 2x açıkken `off`. 1x'te bu bir zevk tercihi; koyulaşma rahatsız ederse CAS 0,5 daha ılımlı bir ara yol (kenar 1,11, hale %1,6).

## Bedel ve bilinmeyenler

* Kodlayıcı ve çözücü **4 kat piksel** işler. Pil, ısı, aynı anda açılabilen pencere sayısı ve gecikme **ölçülmedi**. Büyük pencereler 2,5K tavanına sığmadığı için 1x kalır.
* Bu yazı sayfasında bitrate artmadı (2x H.265 ~1,9 Mbps); video ve oyunda artabilir.
* Çizim Android'in değil Chromium'un; telefonun kodlayıcısı ve ekranınız test edilmedi. Son karar sizin gözünüzün, cihazda.

## Ek: RDP'nin renk modu (AVC444) ve 1:1'de renk kaybını geri almak

Bu, incelemede **gözle en belirgin** çıkan 1:1 iyileştirmesidir: renkli yazı.

### RDP ne yapıyor?

Kaynak: [FreeRDP](https://github.com/FreeRDP/FreeRDP) (`libfreerdp/primitives/prim_YUV.c`, `libfreerdp/codec/h264.c`, `master`), açık kaynaklı RDP uygulaması.

* **Ana kare:** sıradan 4:2:0 H.264 (parlaklık + çeyrek renk).
* **Ek kare:** atılan renk örnekleri, ikinci bir 4:2:0 kareye yerleştirilip **aynı kodlayıcıdan** geçirilir; alıcı ikisini birleştirip 4:4:4 kurar.
* Her güncellemede `LC` alanı "ikisi / yalnız parlaklık / yalnız renk" der; değişmeyen taraf gönderilmez.

### Ölçüm (referans: 1x kaynağın kendisi)

Sekiz renk çifti, 600×600, H.265. "Renk hatası": renkli piksellerde Cb+Cr farkı, 0–255 (küçük iyi).

| Yol | Renk hatası | RGB PSNR | Telefonda değişiklik |
|---|---|---|---|
| Bugün (4:2:0) | 12,9 | 27,8 dB | — |
| PC onarımı, düzlemlerden, kapısız | 1,1 | 40,3 | Yok |
| PC onarımı, tarayıcının RGB'sinden | 8,1 | 32,1 | Yok |
| RDP tarzı ek renk karesi (8,5 Mbps; bugün 6,8) | 0,4 | 53,8 | scrcpy'de GL filtresi |
| Gerçek 4:4:4 kodlayıcı | 0,7 | 51,4 | Telefonda yok |

![renk karşılaştırması](text_quality/5_renk_karsilastirma.png)

### PC onarımı nasıl çalışıyor?

Düz zemin üstündeki yazıda her piksel iki rengin karışımıdır, yani renk parlaklığın doğrusal bir fonksiyonudur. Parlaklık tam çözünürlükte gelir. Küçük renk düzleminde 3×3 pencereye `renk = a·parlaklık + b` uydurulur, sonra tam çözünürlüklü parlaklığa uygulanır.

**Kusuru ve çözümü** (kodlayıcısız zorlama testi, `stress.py`, `gate.py`, `siting.py`):

* Fotoğraf benzeri içerikte varsayım tutmaz ve kapısız onarım görüntüyü **bozar** (3,6 → 9,7).
* **Güven kapısı** (doğrunun açıklayamadığı pay < 0,1 ise tam onarım, > 0,4 ise hiç): fotoğraf bugünküyle aynı kaldı, yazı 13,7 → 3,1.
* Kazanç telefonun rengi **hangi konumdan örneklediğine** bağlı. PC konumu yanlış varsayarsa yazı sonucu 8,4 ya da 13,2'de kaldı; doğru bilirse üç konumda da 2,2–3,1.
* Gerçek H.265 kodlamasından sonra, kapılı, merkez konumu: **13,7 → 4,6**.

![kapılı onarım](text_quality/6_renk_onarimi.png)

### Gerekli değişiklikler (uygulanmadı; gölgelendirici çalıştırılmadı)

1. **Önce telefonun örnekleme konumunu ölç:** 1 piksellik renkli dikey/yatay çizgili bir test sayfası aç, çözülen karenin U/V düzlemine bak (ya da akışın VUI `chroma_sample_loc_type` alanını oku).
2. Düzlemleri al: `await frame.copyTo(buffer)` → `I420`/`NV12`; üç dokuya yükle.
3. İki geçişli WebGL2 (`sharpPresenter` yanında):

```glsl
// geçiş 1 — renk çözünürlüğünde: her texel için a, b ve güven
vec2 meanY = vec2(0); // 3×3 toplamlar: y, yy, c, cc, yc  (y = o renk örneğinin kapsadığı parlaklığın ortalaması)
float varY = syy - sy*sy, varC = scc - sc*sc, cov = syc - sy*sc;
float a = cov / (varY + 1e-4);
float b = sc - a*sy;
float unexplained = max(varC - a*cov, 0.0) / (varC + 1e-6);   // U ve V için; büyüğü kullanılır
float trust = clamp((0.4 - unexplained) / 0.3, 0.0, 1.0);

// geçiş 2 — tam çözünürlükte (a, b, trust 3×3 yumuşatılmış ve çift doğrusal örneklenmiş)
float y = texture(lumaTex, uv).r;
float plain = texture(chromaTex, chromaUv).r;                 // chromaUv: ölçülen konuma göre kaydırılmış
float c = mix(plain, a*y + b, trust);
```

4. Ayarlarda kapatılabilir olsun.

**Bilinmeyenler:** donanım çözücüden `copyTo` kare başına GPU'dan okuma demektir (süresi ölçülmedi); her pencere bir WebGL2 bağlamı ister (tarayıcı sınırı ~16, `sharpPresenter` bunu gözetiyor); degrade üstüne renkli yazı gibi ara içerikler denenmedi; çizim Android'in değil Chromium'un.

**RDP yolu** daha kesin sonuç verir (0,4) ama telefonda `OpenGLFilter` ile ikinci renk karesi üretmeyi, scrcpy yamasını, PC'de birleştirmeyi ve ~%25 daha fazla bit hızını gerektirir; kodlanan piksel sayısı da artar (bu testteki yerleşimde 3 katı, RDP'de 2 katı). Testte renk, gri tonlar olarak parlaklığa yazıldığı varsayıldı; telefon kodlayıcısında doğrulanmadı.

**Öneri:** önce 1. adım (ölçüm), sonra PC onarımı. 2x üst örnekleme ile birlikte kullanmaya gerek yok: 2x renk kaybını zaten kapatır.
