> **Language note:** Turkish (translation is on the [roadmap](../docs/ROADMAP.md)). How the PyAV wheel of the remote control process is built: the one on PyPI cannot capture a window.

# Pencere yakalayan PyAV paketi

PyPI'daki `av` 19.1.0 paketinin FFmpeg'inde `gfxcapture` kapalıdır; nedeni yalnız Windows ARM derlemesidir. x64 için aynı derleme düzeni
tek satırı çıkarılarak çalıştırılır. Sonuç bir kez üretilir ve `backend/wheels/` klasöründe durur. PyAV sürümü
`backend/opendex_remote/requirements.txt` içinde değişince yeniden üretilir.

Tüm ekran (`ddagrab`) PyPI'daki paketle de çalışır. Yani ölçüme bu dosya beklenmeden başlanabilir:
`python -m opendex_remote.trial.picture nvidia-screen`.

## Gerekenler

- Windows 11 x64, Python 3.12, git
- [MSYS2](https://www.msys2.org), **MINGW64** kabuğunda: `pacman -S base-devel openssl-devel mingw-w64-x86_64-pkgconf mingw-w64-x86_64-gcc mingw-w64-x86_64-nasm`
- Visual Studio Build Tools, "C++ ile masaüstü geliştirme" (PyAV'nin kendisi için)

## 1. FFmpeg

MSYS2'nin MINGW64 kabuğunda. `MSYS2_PATH_TYPE=inherit` ile açılır, böylece Windows'un Python'u da görünür.

```bash
git clone --branch 9.1-2 --depth 1 https://github.com/PyAV-Org/pyav-ffmpeg /c/of/pyav-ffmpeg
cd /c/of/pyav-ffmpeg
sed -i '/--disable-filter=gfxcapture/d' scripts/build-ffmpeg.py
git diff --stat                          # tam bir satır eksilmiş olmalı
python -m venv /c/of/venv && source /c/of/venv/Scripts/activate
mkdir -p source && python scripts/grab.py    # kaynaklar, özetleri denetlenir
python scripts/build-ffmpeg.py 'C:\of\vendor'
grep -rl CONFIG_GFXCAPTURE_FILTER=yes --include=config.mak build
```

Son satır bir dosya adı yazmalı. Hiçbir şey yazmazsa MSYS2'nin Windows başlıkları eskidir (`windows.graphics.capture.interop.h`): `pacman -Syu`, sonra baştan.

## 2. PyAV

"x64 Native Tools Command Prompt for VS" içinde. Sürümün sonundaki `+gfx1`, pip'in bunu PyPI'dakine tercih etmesini sağlar.

```bat
cd C:\of
py -3.12 -m venv wheel && wheel\Scripts\activate
pip install build delvewheel
pip download av==19.1.0 --no-deps --no-binary av && tar xf av-19.1.0.tar.gz && cd av-19.1.0
powershell -c "(gc av\about.py) -replace '19\.1\.0','19.1.0+gfx1' | sc av\about.py"
set "INCLUDE=C:\of\vendor\include;%INCLUDE%"
set "LIB=C:\of\vendor\lib;%LIB%"
python -m build --wheel
delvewheel repair --add-path C:\of\vendor\bin -w C:\of\out dist\av-19.1.0+gfx1-*.whl
```

## 3. Denetle ve yerine koy

```bat
pip install C:\of\out\av-19.1.0+gfx1-cp312-cp312-win_amd64.whl
cd C:\of
python -c "import av; [av.filter.Filter(n) for n in ('gfxcapture','ddagrab','scale_d3d11')]; [av.Codec(n,'w') for n in ('h264_nvenc','h264_amf','h264_mf')]; print('tamam')"
```

`tamam` yazınca dosya `backend/wheels/` klasörüne kopyalanır. `python backend/build_remote.py` onu oradan kurar, yanlış paketle derlemez.

## Lisans

Bu FFmpeg x264 ve x265 ile derlenir, yani GPL'dir; OpenDeX de öyle. Dağıtımla birlikte verilen kaynak bağlantısı (`THIRD_PARTY_NOTICES.md`)
FFmpeg'in 9.1 sürümünü ve `pyav-ffmpeg` 9.1-2 deposunu, çıkarılan satırla birlikte söyler.
