> **Language note:** Turkish (translation is on the [roadmap](../ROADMAP.md)). How the live picture of a PC window or screen is captured and encoded for the phone, how it is measured, and the limits that decide whether FFmpeg's chain stays.

# PC ekranının telefona giden görüntüsü

Zincir: `gfxcapture` (pencere) ya da `ddagrab` (ekran) → `scale_d3d11` → `nvenc`, `amf` ya da Media Foundation. Kare bütün yol boyunca
ekran kartındadır, ana belleğe yalnız kodlanmış paket iner. Kod: `backend/opendex_remote/chain.py`.

## Neden ayrı süreç

FFmpeg'in iki kaynağı da ekran dururken C içinde bekler ve geri çağrılamaz. Görüntüyü kesin kapatmanın yolu süreci bitirmektir; kodlayıcıyı
ve kaynağı sürücü o anda geri alır. Ekran kartı sürücüsü çökerse imleç, ses ve bağlantı bundan etkilenmez.

## Ölçü

`backend` klasöründe, ekranda hep 60 fps bir şey oynarken (tam ekran bir video):

```text
python -m opendex_remote.trial.picture nvidia-screen
python -m opendex_remote.trial.picture nvidia-window --window "Film" --minutes 30
python -m opendex_remote.trial.picture nvidia-colour --minutes 1 --save colour.h264
```

Ad ekran kartıyla başlar (`nvidia`, `amd`, `intel`). `--window` için `scripts/build_ffmpeg_wheel.md` paketi gerekir.

| Ölçü | Sınır | Tutmazsa |
|---|---|---|
| Üç ekran kartı ailesinde zincir kurulur | üçü de | Rust yakalama modülü (`backend/opendex_remote_capture/`) yazılır |
| Yakalamadan kodlanmış pakete p95, 1080p | 12 ms | aynı |
| Kare hızı, 1080p | 55 fps | aynı |
| 30 dakikada bellek artışı, kendiliğinden kopma | 50 MB, hiç | aynı |
| Renk: `colour.h264` ile ekran yan yana | gözle fark yok | `chain.py` içindeki renk etiketi değişir |

**Yakalamadan pakete:** karenin kaynaktan alındığı an ile paketin kumanda sürecine vardığı an arası. Kaynak kendi başlangıcından sayar;
en az bekleyen kare bu başlangıcın yerini verir.

## Sonuçlar

| Tarih | Ekran kartı | Kaynak | Kodlayıcı | p50 | p95 | p99 | fps | Bellek |
|---|---|---|---|---|---|---|---|---|
