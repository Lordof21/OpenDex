> **Language note:** Turkish (translation is on the [roadmap](../ROADMAP.md)). End-to-end performance analysis of the video path and input latency: what was measured, what was modelled, what is still unknown, and the proposed changes.

# Görüntü aktarımı ve uçtan uca gecikme: performans analizi

İncelenen kod: `main` @ `bae3a8c` · scrcpy sunucusu: `v5.2` + 5 OpenDeX yaması (temiz uygulandı, kaynak okundu) · **Ürün kodu değiştirilmedi.**
Ölçüm betikleri: [`video_latency/`](video_latency/) · hepsi (telefon gerektirmeyenler): `docs/research/video_latency/run.sh`

Her sayının yanında türü yazılı:

| Etiket | Anlamı |
|---|---|
| **[Ö]** | Bu analizde ölçüldü (Linux, 4 çekirdek Xeon 2,1 GHz, headless Chromium, **yazılım çözme**, sahte telefon). Sizin PC'nizde mutlak değerler farklı olur |
| **[M]** | Matematiksel model; girdisi belirtilir, ölçüm değildir |
| **[R]** | Projenin önceki raporundan (gerçek telefon) |
| **[K]** | Kod okumasından; çalıştırılmadı |
| **[?]** | Bilinmiyor; telefon gerekir |

## 1. Özet

1. **PC tarafındaki hat zaten hızlı.** 1080p60'ta telefonun çıkışından `drawImage`'e p50 ~11 ms; bunun ~9–10 ms'si çözme (yazılım), backend'in payı 1–2 ms **[Ö]**.
2. **Büyük gecikme kaynağı telefon ↔ PC taşıması** (Wi-Fi/adb). Boşta ek ~4 ms, dosya aktarımı varken ~19 ms, Wi-Fi aynı yönde doluyken ~40 ms (p95 64), adb burst açılırsa ~400 ms **[M, girdi R]**.
3. **En büyük eksik: gerçek gecikme ölçülmüyor.** Oysa gereken parçaların hepsi projede var (telefon saati modeli + video PTS). Kamerasız ölçüm ~30 satırlık iş **[K]**.
4. **WebSocket sıkıştırması gereksiz yere açık.** Kapatmak backend→arayüz süresini kare başına 0,5–0,7 ms kısaltıyor, CPU'yu belirgin düşürüyor **[Ö]**.
5. **Olası bir hata:** PC kilitlenince video okuması duruyor; telefondaki sunucunun 10 sn'lik gönderme zaman aşımı var **[K]**. Önce bu doğrulanmalı.

### Öncelik listesi (iş sırası)

| # | İş | Kazanç | Efor | Güven | Kabul ölçütü |
|---|---|---|---|---|---|
| P0 | `set_away` + 10 sn zaman aşımını cihazda doğrula (§6.1) | Olası pencere kaybını önler | 1 dk test | [K] | Video oynarken PC 2 dk kilitli kalınca pencereler canlı döner |
| P1 | Yakalama→çizim gecikmesini HUD'a ekle (§6.2) | Diğer her kararın ölçüsü | ~30 satır | [K] | F8'de Wi-Fi ve USB için p50/p95 okunuyor |
| P2 | `ws_per_message_deflate=False` (§6.3) | 0,5–0,7 ms/kare + CPU | 1 satır | [Ö] | `ws.extensions === ''` |
| P3 | Dosya aktarımına hız sınırı (§6.4) | Aktarım sırasında onlarca ms | ~30 satır | [R] + [?] | Aktarım sürerken HUD p95, boştakine yakın |
| P4 | Pencere açılışında 150 ms yoklamayı 20 ms yap (§6.5) | Açılışta ort. ~70 ms | 1 satır | [Ö] | Açılış süresi düşer, hata oranı artmaz |
| P5 | Başlık+veriyi tek `write` yap (§6.6) | Yalnız kuyruk (p99) | yama 0006 | [Ö]+[?] | §5 sondasında `header_alone=0` |

## 2. Hat: dokunmadan piksele

```
fare → React (phoneInput.js) → WS JSON → backend /ws/input → ControlSocket → adb → telefon
telefon: Controller → injectInputEvent(ASYNC) → uygulama çizer → SurfaceFlinger → VD yüzeyi → MediaCodec
       → Streamer: write(12 B) + write(veri) → adbd → Wi-Fi/USB → adb sunucusu
PC:    read_video_socket → FrameBroadcaster → WS → videoDecoder.js (WebCodecs) → canvas → bileşimleyici → ekran
```

### 2.1 Yalnız değişen kare gönderilir — bunun sonuçları

Sanal ekran değişmezse kodlayıcıya yeni kare gelmez. scrcpy `KEY_REPEAT_PREVIOUS_FRAME_AFTER = 100 ms` ayarlar: son kare 100 ms sonra **bir kez** tekrarlanır (Android belgesindeki davranış) **[K]**. Bu yüzden:

* **60 fps hesapları üst sınırdır.** Durağan ekranda trafik, CPU ve sıkıştırma maliyeti sıfıra yakındır. Maliyetler yalnız kaydırma, video, oyun ve animasyonda oluşur.
* **Seyrek karede "son kare bekletiliyor mu?"** sorusu önemlidir: çözücü bir kareyi ancak sonraki gelince verseydi, gecikme kare aralığı kadar (yüzlerce ms) olurdu. Test: 500 ms'de bir değişim + 100 ms'de tekrar. 60 karenin 60'ı çizildi, p50 60 fps ile aynı; **bekletme yok** **[Ö]**. Sınır: test akışı x264'ün SPS'i ile; telefonun SPS'i ve PC'nizin donanım çözücüsü farklı davranabilir **[?]** (P1 ölçümü bunu gösterir).
* **FPS tek başına gecikme göstergesi değildir**; düşük FPS durağan ekranda normaldir.

### 2.2 Gecikme bütçesi (tek yön, telefon → ekran)

| Aşama | Süre | Tür |
|---|---|---|
| Uygulamanın çizmesi + SurfaceFlinger (60 Hz) | 0–16,7 ms bekleme + çizim | [?] |
| Donanım kodlayıcı (`KEY_LATENCY=1`, `KEY_PRIORITY=0` zaten açık) | bilinmiyor | [?] |
| Serileştirme: 8 Mbps@60 → ort. 16,7 KB/kare | Wi-Fi 400 Mbps'te ~0,3 ms; 200 KB anahtar kare ~4 ms | [M] |
| Taşıma (adb akışı) | RTT/2 ≈ 1 ms (RTT 2) · 3,6 ms (RTT 7,3) · §3 | [M] |
| Backend: okuma + dağıtım | ~0,2 ms | [Ö] |
| WebSocket → tarayıcı | 1,2–1,7 ms (sıkıştırma açık) / 0,5–1,0 ms (kapalı) | [Ö] |
| Çözme + `drawImage` | 720p ~6 ms, 1080p ~9–10 ms (yazılım) | [Ö]; donanımda [?] |
| Bileşimleyici + ekran (60 Hz) | ~0–16,7 ms + sunum | [?] |

Girdi yönü: `pointermove` → `requestAnimationFrame` beklemesi p50 **0,1 ms** (p95 0,2); tarayıcı → kontrol soketi p50 **0,8–0,9 ms** (p95 ~1,0) **[Ö]**. Sonrası adb RTT/2 + telefonda enjeksiyon **[?]**.

## 3. Taşıma: matematik

Klasik adb'de (delayed_ack kapalı) bir akışta aynı anda **tek** paket yoldadır; o sırada gelen kareler birikip sonraki pakette gider **[R]**. Model (`adb_model.py`, ±%30 RTT dalgalanması), serileştirme hariç eklenen gecikme **[M]**:

| Durum (RTT [R]) | 60 fps ort / p95 | 30 fps ort / p95 |
|---|---|---|
| USB benzeri (2 ms, varsayım) | 1,0 / 1,3 | 1,0 / 1,3 |
| Wi-Fi boşta (7,3) | 3,6 / 4,6 | 3,6 / 4,6 |
| Dosya çekerken (19,1) | **18,8 / 29,4** | 9,5 / 12,1 |
| Aynı yönde dolu (41,1) | **41,6 / 64,2** | 41,1 / 64,1 |
| adb burst (390) | **398 / 617** | 397 / 615 |

Okuma: RTT < 16,7 ms iken gecikme yalnız RTT/2'dir. RTT kare aralığını aşınca kareler ACK bekler ve gecikme ~RTT'ye çıkar. Yani **yük altındaki RTT'yi düşürmek** (P3), kodda mikrosaniye kazımaktan yüz kat daha değerlidir. Model bant genişliği sınırını ve paket kaybını içermez.

## 4. Testler ve sonuçlar

### 4.1 Video hattı (`video_e2e.py`)

Sahte telefon gerçek H.264'ü scrcpy tel biçiminde yollar; **projenin gerçek** `read_video_socket`, `FrameBroadcaster`, `/ws/video` ve `videoDecoder.js` kodu Chromium'da çalışır. p50, ms; üç koşunun aralığı **[Ö]**:

| | Sıkıştırma açık (bugün) | Kapalı |
|---|---|---|
| 1080p60: backend → tarayıcı | 1,24–1,66 | 0,49–0,71 |
| 1080p60: toplam (telefon çıkışı → `drawImage`) | 10,8–11,5 | 9,9–10,1 |
| 720p60: toplam | 7,1–7,7 | 6,8–7,1 |
| 10 sn'lik akışta süreç CPU'su (sahte telefon dahil) | 0,88–0,94 sn | 0,49 sn |

p95 toplam: 1080p60'ta açık 12,5–13,3, kapalı 11,5–11,6 ms.
Ayrı bir düz gönderim testinde (30 sn'lik akış, yalnız `send_bytes`) backend CPU'su video için 1,12 → 0,02 sn, PCM ses için 0,28 → 0,008 sn; kare gönderme ortancası 0,57 → 0,007 ms **[Ö]**. Bu süre tüm pencerelerin ve girdinin paylaştığı olay döngüsünde harcanıyor.

"Toplam", `drawImage` dönüşünde biter; ekrana çıkış dahil değildir.

### 4.2 Pencere açılışı (`window_open.py`)

`connect_sockets` sunucu hazır olana dek **150 ms'de bir** dener. Gerçek fonksiyon, rastgele hazır olma anıyla 60'ar deneme **[Ö]**:

| Yoklama aralığı | Boşa beklenen ort / p95 | Teori (aralık/2) |
|---|---|---|
| 150 ms (bugün) | 82 / 133 ms | 75 |
| 50 ms | 25 / 46 ms | 25 |
| 20 ms | 11 / 20 ms | 10 |

Aynı bekleme her `unfreeze` ve yeniden kurmada da ödenir.

## 5. Küçük ayrıntılar (thread düzeltmesi türünden arananlar)

Referans: `52b5603` — iroh'un thread'leri her çağrıda Java'ya bağlanıp kopuyordu; adb turu 10 ms uzuyordu, şimdi ~4 ms.

| Aday | Sonuç |
|---|---|
| **Kare başlığı ve verisi iki ayrı `write()`** (`Streamer.writeFrameMeta` + `IO.writeFully`). adbd soketi boşalana kadar okuyup tek paket yapar (AOSP `sockets.cpp`, Android 10 etiketi okundu); iki yazı arasında uyanırsa 12 baytlık ayrı paket çıkar ve veri bir RTT bekler | **Gerçek ama nadir.** Aynı okuma döngüsünü taklit eden `split.c`: karelerin %0,1–4,8'i bölündü, `writev` ile %0 **[Ö, x86]**. Ortalamaya etkisi ihmal edilebilir; Wi-Fi'de p99'a etkiler. Telefonda oran **[?]** → `phone_split_probe.py` |
| `pointermove` içinde `requestAnimationFrame` | Sorun değil: 0,1 ms **[Ö]** (CDP ile üretilen girdi; gerçek fare ile HUD'dan teyit edilebilir) |
| Python'da `header + payload` kopyası, kare başına `await`, kuyruk | Sorun değil: telefon→backend ~0,2 ms'nin içinde **[Ö]** |
| Kodlayıcı düşük gecikme bayrakları | Zaten açık (`KEY_LATENCY=1`, `KEY_PRIORITY=0`) **[K]**; önerilecek bir şey yok |
| Çözücü seyrek karede son kareyi tutuyor mu | Testte hayır **[Ö]**; donanımda [?] |
| Video ile aynı olay döngüsünde `adb.exe` başlatma (Windows'ta `CreateProcess` döngü iş parçacığında) | Linux'ta ~1 ms **[Ö]**, Windows'ta **[?]**. `spawn_block.py "C:\...\adb.exe"` ile ölçün; 10 ms'yi geçerse ayrı bir thread'den başlatmak değer |
| scrcpy sunucusu her pencere açılışında yeniden `adb push` ediliyor (dosya adı her seferinde farklı; bilinçli bir çözüm) | Süresi [?]; açılış ölçümünde bakılmalı |

## 6. Gerekli değişiklikler (uygulanmadı)

### 6.1 P0 — `set_away` video soketini okumayı bırakıyor

Zincir **[K]**: PC kilitlenir ya da panik tuşu (`presence/away.js`) → `POST /api/system/away` → pompa okumayı durdurur (`session_reconfigure.py`, `await self._present.wait()`) → adb tamponları dolar → sunucunun video soketindeki `SO_SNDTIMEO = 10 sn` (`DesktopConnection.java`) dolar → kodlayıcı iş parçacığı biter; yama README'sine göre bu "kopan bağlantı" sayılır (20 sn sonra uygulamalar telefonun arka planına gider). Ekran durağansa tampon dolmaz ve sorun görünmez.

**Doğrulama:** pencerede video oynat → Win+L → 2 dk bekle → dön. Logda `Video socket send timeout` ara.

Doğrulanırsa öneri: okumaya devam et, dağıtma; dönüşte zinciri yeniden başlat (ağ trafiği sürer, pencereler yaşar):

```python
# streams/broadcaster.py — FrameBroadcaster
def break_chain(self) -> None:
    """Frames were dropped on purpose: nobody gets a delta before the next key frame."""
    self._gop = []
    for client_id, queue in self._queues.items():
        self._wipe(queue)
        self._states[client_id].needs_key = True

# windows/session_reconfigure.py — _on_chunk
if not self._present.is_set():
    if meta.is_config:
        broadcaster.remember_config(chunk)
    return                      # keep reading (the phone must never block), deliver nothing
await broadcaster.broadcast(chunk, is_key_frame=meta.is_key_frame, is_config=meta.is_config)

# set_away(False), request_keyframe'den önce
if (b := self._broadcasters.get(window_id)) is not None:
    b.break_chain()
```

### 6.2 P1 — Gerçek "yakaladı → çizdi" süresi

Ses için zaten `POST /api/audio/clock` telefon saatini veriyor ve `deviceClock.perfAt(ptsUs)` onu sayfa saatine çeviriyor. Video PTS'i kodlayıcı yüzeyinin zaman damgasıdır ve büyük olasılıkla aynı monoton saattir — **cihazda doğrulanmalı** (sonuç 0–1000 ms aralığında çıkmalı). Tekrar karelerinin PTS'i yapay olduğu için p50'ye bakın.

```js
// media/streamStats.js
import { deviceClock } from './deviceClock.js';
// _resetWindow: this._g2g = [];
// onFrameRendered(nowMs, ptsUs) içine:
const capturedAt = deviceClock.perfAt(ptsUs);
if (capturedAt != null) this._g2g.push(nowMs - capturedAt);
// snapshot():
const v = this._g2g.sort((a, b) => a - b);
captureToPaintP50: v.length ? round(v[v.length >> 1], 1) : null,
captureToPaintP95: v.length ? round(v[Math.floor((v.length - 1) * 0.95)], 1) : null,

// window/LatencyHudOverlay.jsx — HUD açıkken saat yoklaması
useEffect(() => {
  if (!live) return undefined;
  const probe = () => useAudioMixerStore.getState().probeClock();
  probe();
  const id = setInterval(probe, 5000);
  return () => clearInterval(id);
}, [live]);
```

Ölçüm planı: {USB, Wi-Fi} × {boşta, dosya çekerken} × {durağan yazı yazma, video}; her biri 60 sn, p50/p95 kaydedilir. Telefonun dokunmaya tepki süresi ve ekranın sunumu bunun dışında kalır; onlar için 240 fps kamera gerekir.

### 6.3 P2 — Sıkıştırmayı kapat

```python
# backend/app/main.py — uvicorn.Config(...)
ws_per_message_deflate=False,   # video is already compressed and PCM travels over loopback: deflate only costs CPU
```

Yan etki: Docker/uzak kullanımda `/ws/events` JSON'u da sıkıştırılmaz (küçük mesajlar).

### 6.4 P3 — Toplu aktarıma hız sınırı

Önceki ölçüm **ayrı TCP bağlantısında**: 60 MB/s sınırı telefon→PC yankısını 38 → 7 ms'ye indirdi **[R]**. adb taşımasının içinde aynı etki ayrıca ölçülmeli **[?]**. Yalnız Wi-Fi'de ve açık video penceresi varken:

```python
class Pacer:
    """Token bucket for bulk copies that share the link with live video."""
    def __init__(self, bytes_per_s: float, burst: int = 256 * 1024) -> None:
        self.rate, self.burst, self.tokens, self.at = bytes_per_s, burst, burst, time.perf_counter()

    async def take(self, n: int) -> None:
        now = time.perf_counter()
        self.tokens = min(self.burst, self.tokens + (now - self.at) * self.rate) - n
        self.at = now
        if self.tokens < 0:
            await asyncio.sleep(-self.tokens / self.rate)

# fs aktarım döngüsünde, her parça için (tek Pacer tüm aktarımlarca paylaşılır):
await pacer.take(len(chunk))
```

Çekmede (telefon→PC) yavaş okumak geri basınç yaratır; yine de sonucu HUD ile doğrulayın. Hız sabit seçilmek yerine HUD RTT'sine göre uyarlanabilir (ikinci adım). **adb burst/delayed_ack paylaşılan taşımada açılmamalı** (400 ms).

### 6.5 P4 — Yoklama aralığı

```python
# windows/scrcpy_launcher.py — connect_sockets
retries: int = 375, retry_delay_s: float = 0.02,   # same 7.5 s budget, ~10 ms lost instead of ~75
```

`encoder_stress_test.py` dahil çağıranların varsayılanı kullandığını kontrol edin. Her başarısız deneme forward üzerinden bir bağlantıdır; Wi-Fi'de log ve süreyle izleyin.

### 6.6 P5 — Başlık ve veri tek yazı (yama 0006; önce sondayla doğrula)

```java
// device/Streamer.java
private ByteBuffer frame = ByteBuffer.allocateDirect(256 * 1024);

// writePacket içinde, sendFrameMeta iken:
int size = buffer.remaining();
if (frame.capacity() < 12 + size) {
    frame = ByteBuffer.allocateDirect(12 + size);
}
frame.clear();
frame.putLong(config ? PACKET_FLAG_CONFIG : keyFrame ? pts | PACKET_FLAG_KEY_FRAME : pts).putInt(size).put(buffer);
frame.flip();
IO.writeFully(fd, frame);       // one write: one adb packet
```

Bedeli kare başına bir kopya (16 KB için mikrosaniyeler).

## 7. Şimdilik yapılmaması gerekenler

* Backend'i başka dile taşımak: payı 1–2 ms, büyük kısmı tek satırla gidiyor.
* Java daemon optimizasyonu: video kareleri ondan geçmiyor.
* QUIC/WebTransport ya da adb'siz özel taşıma: tavan kazancı yüksek ama büyük iş; P1 verisi olmadan karar verilmemeli.
* Kodlayıcı bayraklarıyla oynamak: düşük gecikme bayrakları zaten açık.

## 8. Sınırlar

* Telefon bağlı değildi: telefon içi süreler, Wi-Fi ve Windows/WebView2 donanım çözme **ölçülmedi**.
* Test akışı sentetik (`testsrc2`, x264); gerçek uygulama içeriği ve telefonun H.265 çıkışı farklı olabilir.
* §3 bir modeldir; RTT girdileri tek telefon/hotspot ölçümünden gelir.
* §6'daki kodlar **çalıştırılmamış taslaklardır**.
* `phone_split_probe.py` yalnız sahte bir akışta doğrulandı (kasıtlı bölünen 25/100 kareyi ve 7 ms gecikmeyi doğru buldu); telefonda çalıştırılmadı.
* `scid` başlatma, ses hattı, Workspace kırpma ve küçültme (`sharpPresenter`) süreleri bu turda ölçülmedi.
