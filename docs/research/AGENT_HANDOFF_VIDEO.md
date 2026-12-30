> **Language note:** Turkish. A self-contained work order for a coding agent: WebSocket compression, 4:2:0 colour loss (RDP-style vs PC-side repair), text sharpness, and one possible bug.

# Uygulama görevi: görüntü aktarımı ve yazı kalitesi

Temel: `main` @ `bae3a8c`. Araştırma sırasında **ürün kodu değiştirilmedi** ve **telefonda hiçbir şey denenmedi**. Ayrıntılar ve ölçüm betikleri `origin/ccr-c48de400-75wvg3` dalında, `docs/research/` altında (`VIDEO_LATENCY_ANALYSIS.md`, `TEXT_QUALITY_1TO1.md`).

> O dalın geçmişi `main` ile ortak değil. **Merge etme, rebase etme.** Dosyaları `git show origin/ccr-c48de400-75wvg3:docs/research/<dosya>` ile oku; çalışmanı güncel `main`'den açtığın dalda yap.

## Kurallar

* Her görev ayrı commit. Sırayla ilerle; "Dur" yazan yerde sonucu kullanıcıya bildir, kendin karar verme.
* Cihaz gerektiren adımı yapamıyorsan "yapılmadı" de; tahmini sonuç gibi yazma.
* Mevcut testler geçmeli: `frontend`'de `npm run lint && npm test`; `backend` testleri.
* Görsel davranışı değiştiren her şey ayarla kapatılabilir olmalı.

## Görev 0 — Olası hata: kilitliyken pencerelerin düşmesi (önce doğrula)

Koddan okundu, doğrulanmadı: PC kilitlenince (`frontend/src/presence/away.js` → `POST /api/system/away`) `backend/app/windows/session_reconfigure.py` video soketini okumayı bırakıyor. Telefondaki sunucuda gönderme zaman aşımı 10 sn (`DesktopConnection.SEND_TIMEOUT_MS`, OpenDeX yaması).

1. Test: pencerede video oynat → PC'yi 2 dk kilitle → dön. Logda `Video socket send timeout` ara.
2. Yalnız doğrulanırsa düzelt: okumaya devam et, dağıtma; dönüşte zinciri kır ve anahtar kare iste.

```python
# streams/broadcaster.py — FrameBroadcaster
def break_chain(self) -> None:
    self._gop = []
    for client_id, queue in self._queues.items():
        self._wipe(queue)
        self._states[client_id].needs_key = True

# session_reconfigure.py — _on_chunk, broadcast'ten önce ("await self._present.wait()" kaldırılır)
if not self._present.is_set():
    if meta.is_config:
        broadcaster.remember_config(chunk)
    return
# set_away(False): request_keyframe'den önce her pencerenin broadcaster'ında break_chain()
```

`set_away`'in mevcut testlerini güncelle ve "away iken okunur, dağıtılmaz; dönüşte ilk kare anahtar karedir" testi ekle.

## Görev 1 — WebSocket sıkıştırmasını kapat

`backend/app/main.py`, `uvicorn.Config(...)` (`ws_max_size` satırının yanı):

```python
ws_per_message_deflate=False,   # video is already compressed; deflate only costs CPU (lossless either way)
```

* **Görüntü kalitesine etkisi yok:** deflate kayıpsızdır.
* Ölçülen (Linux, sahte telefon): backend → tarayıcı kare başına 1,2–1,7 → 0,5–1,0 ms; 10 sn'lik 60 fps akışta süreç CPU'su 0,9 → 0,49 sn.
* Kabul: tarayıcıda `/ws/video` soketinin `ws.extensions` değeri `''`; uvicorn'u başlatan başka bir yol varsa (Docker, betik) orada da kapalı.

## Görev 2 — Renkli yazı: 4:2:0 renk kaybı

Video her 2×2 piksele tek renk taşır; renkli ince yazı bu yüzden soluyor.

![karşılaştırma](text_quality/7_renk_yollari.png)

Aynı sayfa, H.265, x265, referans kaynağın kendisi. Renk hatası = renkli piksellerde |ΔCb|+|ΔCr|, 0–255:

| Yol | Hata | Ek ağ | Telefonda |
|---|---|---|---|
| 4:2:0 (bugün) | 13,7 | — | — |
| 4:2:2 | 8,7 | ölçüm tutarsız | Destek büyük olasılıkla yok (doğrulanmadı) |
| **4:2:0 + PC onarımı** | **4,6** | **0** | Değişiklik yok |
| 4:2:0 + ek renk karesi (RDP tarzı) | 0,6 | ~+%25 (6,8 → 8,5 Mbps) | scrcpy yaması |
| 4:4:4 | 0,9 | ölçüm tutarsız | Telefonda yok |

**Karar: 2A yapılacak. 2B yalnız kullanıcı 2A'yı yetersiz bulursa.** 4:2:2'nin peşinden gitme.

### 2A-1. Ölç (Dur noktası)

1. **Renk örnekleme konumu:** telefonda 1 px'lik kırmızı/mavi dikey ve yatay çizgiler gösteren bir sayfa aç; çözülen karenin U/V düzlemine bak (`VideoFrame.copyTo`), SPS VUI'deki `chroma_sample_loc_type` ile karşılaştır. Merkez mi, sol mu, sol üst mü?
2. **Maliyet:** Windows/WebView2'de donanım çözücüden `await frame.copyTo(buf)` 720p ve 1080p'de kaç ms? `frame.format` ne (`NV12`, `I420`, null)?

**Dur:** konum belirlenemiyorsa, `format` null ise ya da maliyet birkaç ms'yi aşıyorsa kullanıcıya bildir.

### 2A-2. PC onarımı

Fikir: düz zemindeki yazıda renk parlaklığın doğrusal fonksiyonudur; parlaklık tam çözünürlükte gelir. Referans gerçekleme Python: `text_quality/gate.py` (`fit`, `gated`) ve `siting.py`.

* Renk çözünürlüğünde, 3×3 pencerede: `a = cov(Y,C)/(var(Y)+1e-4)`, `b = mean(C) - a*mean(Y)`. `Y` = o renk örneğinin **ölçülen konuma göre** kapsadığı parlaklık.
* **Güven kapısı (zorunlu):** `unexplained = max(var(C) - a*cov, 0)/(var(C)+1e-6)`; U ve V'nin büyüğü; 3×3 ortalanır; `trust = clamp((0.4 - unexplained)/0.3, 0, 1)`.
* Tam çözünürlükte: `C = mix(plainC, box3(a)*Y + box3(b), trust)`.
* Yer: `frontend/src/media/videoDecoder.js` `_paint` (bugün `ctx2d.drawImage`) için ayrı bir WebGL2 sunucu modülü; `sharpPresenter.js` kalıbını izle (tembel kurulum, bağlam kaybı, ~16 bağlam sınırı). `_paint` senkron ve `frame.close()` çağırıyor; `copyTo` asenkron, kare sırası ve kapatma buna göre ele alınmalı.
* Ayar: "Renkli yazıyı onar", **varsayılan kapalı**.

Kabul:
* Birim test: düz zemin renkli yazıda hata en az yarıya iniyor; rastgele fotoğraf benzeri girdide bugünkünden kötü değil (kapısız sürüm burada 3,6 → 9,7 bozmuştu).
* Cihazda önce/sonra ekran görüntüsü; F8 HUD'da fps düşmüyor.

Bilinen zayıflık: parlaklıkları yakın iki renk (mavi üstünde kırmızı) zor. Konum yanlışsa kazanç neredeyse kaybolabiliyor (14,5 → 13,2).

### 2B. RDP tarzı ek renk karesi (isteğe bağlı, büyük iş)

FreeRDP (`libfreerdp/primitives/prim_YUV.c`, `codec/h264.c`): AVC444 = ana 4:2:0 kare + atılan renkleri taşıyan ikinci 4:2:0 kare, aynı kodlayıcıdan; değişmeyen kısım gönderilmez (`LC`).

Bizde karşılığı: scrcpy sunucusunda `opengl/OpenGLFilter` ile (`NewDisplayCapture` zaten kullanıyor) kodlayıcı yüzeyine daha büyük bir kare çiz: üstte normal görüntü, altta tam çözünürlüklü U ve V **gri ton** olarak; PC'de gölgelendiriciyle birleştir.

* Testteki paketleme 3 kat piksel kodlar (RDP'ninki 2 kat). Girdi eşlemesi, `flex_display`, boyut tavanları ve eşzamanlı pencere sayısı etkilenir.
* Gri → Y eşlemesinin telefon kodlayıcısında birebir korunduğu **doğrulanmadı**; prototipte ilk bunu ölç.
* **Dur:** başlamadan kullanıcıdan onay al.

## Görev 3 — Siyah/gri yazı: netlik ve titreme (renkten bağımsız)

1. Varsayılan `sharpening_mode='adaptive'` kenarı 1,36 kata çıkarıyor, hale ve titreme yapıyor. **Varsayılanı kendiliğinden değiştirme**; kullanıcı yan yana karşılaştırsın.
2. `frontend/src/media/sharpPresenter.js`, tam 2x'te gereksiz yumuşatma (test: 29,2 → 40,1 dB):

```glsl
vec2 d = mix(vec2(0.0), foot * 0.25, step(vec2(1.001), foot)) / level;
```

3. İsteğe bağlı "Net yazı (2x)" ayarı (`window/windowMath/fitBox.js`, `targetDisplaySizeForMode` sonu; DPI 1x boyuttan hesaplanıp 2 ile çarpılır; `FIT_MAX_AREA` ve `MAX_DPI` içinde kalıyorsa). `max_size` (1280) bu pencereleri kesmemeli. Kodlayıcı ve çözücü 4 kat piksel işler; **Dur:** pil/ısı/gecikme ölçülmeden varsayılan yapma.

2x, renk kaybını da büyük ölçüde kapatır; 2x açık pencerede 2A çalışmasın.

## Gecikme tarafında bekleyenler (bu görevin dışında, ayrı istenirse)

`VIDEO_LATENCY_ANALYSIS.md` §6: yakalama→çizim süresini HUD'a ekleme, dosya aktarımına hız sınırı, `connect_sockets` yoklamasını 150 → 20 ms, başlık+veri tek `write`.

## Ölçümlerin sınırı

Linux, headless Chromium çizimi ve yazılım kodlayıcı (x265/x264); Android'in yazı çizimi ve telefonun donanım kodlayıcısı farklıdır. Tablo sayıları yön gösterir; kabul kararı cihazdaki karşılaştırmayla verilir.
