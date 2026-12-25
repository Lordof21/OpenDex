> **Language note:** Turkish (translation is on the [roadmap](../ROADMAP.md)). How the delay of the phone app's touchpad is measured, the limits it has to keep, and the results.

# Telefon touchpad'inin gecikmesi

Ham kayıtlar: [phone-pad-latency/](phone-pad-latency/), kayıt başına bir CSV. İçlerinde metin ya da imleç konumu yoktur.

## Ne, nasıl

| Ölçü | Nasıl | Sınır |
|---|---|---|
| Dokunmadan imlece | 240 fps kamera, monitör ve parmak aynı karede, 100 hareket | p95 30 ms'nin altında |
| Yazılımın payı | `latency record`, USB, 5 dakika | p95 8 ms'nin altında |
| JavaScript kilitliyken | `latency compare`: "JS'i 200 ms kilitle" ve "Animasyonu oynat" açıkken ile kapalıyken | p95 en çok 2 ms artar |
| Kopma | Sürüklerken kablo 10 kez çekilir ve takılır | 10'unda da tuş 300 ms içinde bırakılır, Pad kendisi geri bağlanır |
| Kullanım | Üç kişi, 15 dakika: gezinme, metin seçme, pencere taşıma, kaydırma | Kimse fareye uzanmaz |

**Yazılımın payı** Android'in parmağı örneklediği andan Windows'un `SendInput`'tan döndüğü ana kadar geçen süredir. Dokunmatik panelin
taraması ile monitörün çizmesi içinde değildir, onlar yalnız kamerada görünür.

**İki saat nasıl eşlenir:** telefon saniyede bir `ping` yollar ve içinde o anki saatini, bir önceki cevabın geldiği anı söyler. PC son 50
gidiş dönüşten en hızlı 10'unun ortancasını alır. `clock_error`, en hızlı gidiş dönüşün yarısıdır: gerçek değer bundan fazla sapamaz.

## Adımlar

Telefon USB ile bağlı, geliştirme derlemesi kurulu, `backend` klasöründe:

```text
python -m opendex_remote.trial.latency pair            bir kez
python -m opendex_remote.trial.latency keep            ayrı pencerede, hep açık
python -m opendex_remote.trial.latency record free     5 dakika, parmak hep hareketli
python -m opendex_remote.trial.latency record locked   aynısı, uygulamada iki deneme düğmesi açık
python -m opendex_remote.trial.latency compare free locked
```

`record` kumanda sürecini kendisi çalıştırır, ayrıca `python -m opendex_remote` açılmaz.

## Sonuçlar

| Tarih | Telefon | Ölçü | p50 | p95 | p99 |
|---|---|---|---|---|---|
