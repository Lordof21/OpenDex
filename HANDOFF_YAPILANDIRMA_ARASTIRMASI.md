# Telefona aktarmada yeniden kurulma: sanal ekranı telefona benzetmek mümkün mü? (2026-11-16)

> Cihaz: POCO X7 Pro (2412DPC0AG), Android 16, HyperOS OS3.0. Yöntem: canlı ölçüm (`dumpsys`, `logcat -b events`, gerçek aktarma/geri alma) + telefonun kendi `framework.jar`, `services.jar`, `miui-services.jar`, `miui-framework.jar`, `miui-appcompat.appcontinuity.jar` dosyalarının `dexdump -d` çözümlemesi.
> Kod değişikliği yok; keşif aracı: [tools/handoff-config-probe/probe.py](tools/handoff-config-probe/probe.py). Bu raporun "ölçüldü" dediği yerler cihazda görüldü, "çözümlendi" dediği yerler bytecode okumasıdır (çalıştırılıp denenmedi).

## 1. Sonuç

**Başka oturumun önerdiği yol (sanal ekranın dokunmatik ve renk kipini telefonla eşitlemek) yapılamıyor.** İki nedenle:

1. `colorMode` sanal ekranın *oluşturma ayarından* değil, ekranın **HDR / geniş renk yeteneğinden** geliyor. Sanal ekran aygıtı (`VirtualDisplayAdapter$VirtualDisplayDevice`) bu alanları hiç doldurmuyor; scrcpy'ye yama yazsak da elimizde ayar yok.
2. `touchscreen`, o ekrana yönlendirilebilen **gerçek bir dokunmatik giriş aygıtı** olup olmamasına bağlı. Sanal ekranda yok. (Eklense bile 1. madde tek başına relaunch için yeter.)

Xiaomi'nin tam olarak bu sorun için yazdığı gizli kancalar var (aşağıda §5), ama hepsi ya **ekranın sahibinin Xiaomi'nin kendi uygulaması** olmasını (`com.xiaomi.mirror`, `com.miui.voiceassist`) ya da **bulut listelerini** şart koşuyor. Shell kimliği (uid 2000) bunların hiçbirini taklit edemiyor.

Bunun için ayrı bir "kapsül APK" gerekmiyor; ama sistem düzeyinde kestirme de yok. Aktarmadaki tek yeniden kurulma, `touchscreen`/`colorMode`'u `configChanges`'inde bildirmeyen uygulamalarda kalıyor (Chrome bildiriyor, YouTube ve çoğu uygulama bildirmiyor).

## 2. Kodun kendi sorusu: iki bilinmeyen bit çözüldü

`wm_relaunch_resume_activity` maskesi (gerçek aktarmada ölçüldü: Ayarlar, hem aktarmada hem geri almada `0x2805d08`):

| Bit | Ad | Nereden |
|---|---|---|
| `0x8` | TOUCHSCREEN | standart |
| `0x100` / `0x400` / `0x800` | SCREEN_LAYOUT / SCREEN_SIZE / SMALLEST_SCREEN_SIZE | standart (ön-iniş eşitler) |
| `0x1000` | DENSITY | standart (ön-iniş eşitler) |
| `0x4000` | COLOR_MODE | standart |
| **`0x800000`** | **HyperOS `display=` alanı** (ekran numarası farkı) | `MiuiConfiguration.diff`: `mDisplayId` farklıysa |
| **`0x2000000`** | **HyperOS `screenType`** (`0/0` telefon, `-1/0` sanal ekran) | `diffMiuiConfiguration`: `getScreenType()` farklıysa |

Önemli: `ActivityRecordImpl.handleConfigChanges` **her uygulama için** bu iki biti en başta "karşılanmış" sayıyor (`configChanged |= 0x800000 | 0x2000000`). Yani onlar relaunch nedeni **değil**. Eski notlardaki "iki bilinmeyen bit" çözüldü ve zararsız.

Relaunch'ın gerçek nedenleri: `TOUCHSCREEN` ve `COLOR_MODE` (eşitlenemez), `DENSITY`/`SCREEN_SIZE`/`SCREEN_LAYOUT`/`SMALLEST_SCREEN_SIZE` (ön-iniş eşitler).

## 3. Karar nasıl veriliyor (`ActivityRecord.shouldRelaunchLocked`)

Kısaltılmış: `farklar = Configuration.diff(...)`; `karşılanan = manifestteki configChanges | HyperOS kancası`; **`farklar & ~karşılanan != 0` ise etkinlik yeniden kurulur.** Kancalar (§5) `FORCE_NOT_RELAUNCH` verip bunu atlatabilir.

Ölçüm (`python tools/handoff-config-probe/probe.py`):

| Ekran | dokunma | hdr / widecg | screenType | display |
|---|---|---|---|---|
| 0 (telefon) | finger | hdr / widecg | 0 | 0 |
| sanal ekran | -touch | yok | -1 | ekran no |

Açık etkinliklerin `configChanges`'i: Chrome `0x40005ffb` (dokunma+renk var → kesintisiz), YouTube Music `0x1fbb` (**yalnız COLOR_MODE eksik**), Ayarlar `0x33`/`0x4b3`, HyperOS ana ekranı `0xff3`. Yani çoğu uygulamayı **tek bir bit**, renk kipi, yeniden kurduruyor.

## 4. Neden eşitlenemiyor (çözümlendi: `DisplayContent.computeScreenConfiguration`)

- `colorMode = (displayInfo.isHdr() && wm.hasHdrSupport() ? HDR_YES : HDR_NO) | (displayInfo.isWideColorGamut() && wm.hasWideColorGamutSupport() ? WCG_YES : WCG_NO)`
  - `isHdr()` = ekranda `hdrCapabilities` var mı; `isWideColorGamut()` = `supportedColorModes` içinde geniş gamut modu var mı.
  - `VirtualDisplayDevice.getDisplayDeviceInfoLocked` ad, boyut, yoğunluk, `flags` gibi alanları atıyor; `supportedColorModes` ve `hdrCapabilities`'i hiç atamıyor. Sanal ekranın bunları bildirmesinin yolu yok.
- `touchscreen = FINGER` ancak `InputManagerService.getInputDevices()` içinde **sanal olmayan**, `TOUCHSCREEN` kaynaklı ve `canDispatchToDisplay(cihaz, ekran)` olan bir aygıt varsa. Telefonun dokunmatiği ekran 0'a bağlı.

## 5. Xiaomi'nin gizli relaunch kancaları (hepsi çözümlendi) ve erişim durumu

| Kanca | Koşul | Erişebilir mi? |
|---|---|---|
| **UIAgent ekranı** (`getRelaunchFlag` → `FORCE_NOT_RELAUNCH`, günlük: "config changed with UIAgentDisplay, disable relaunch") | Ekranlardan biri `UIAgentVirtualDisplay` adlı ve sahibi `com.miui.voiceassist`; yalnız `touchscreen`/`colorMode` değişince | **Hayır.** Sahip paket, ekranı oluşturan uid'e bağlı. `DisplayManagerService.validatePackageName(uid, paket)` uid'in paketlerinde olmayan adı reddeder; shell yalnız `com.android.shell` taşır. (uid 0 doğrulamayı atlıyor; cihaz root değil.) |
| **World Circulate** (`TaskStubImpl.isWorldCirculate` → `adaptCirculateConfigChanged`) | Görev sanal ekranda ve ekranın sahibi `com.xiaomi.mirror` (+ paket listesi koşulu) | **Hayır**, aynı sahip doğrulaması. |
| **Car Mirror** (`WindowManagerService.enableCarMirrorRelaunchBlackList(bool, List<String>, int)`) | Paket listede + `touchscreen` ve `colorMode` birlikte değişmiş; sanal ekran tarafında yine sahip `com.xiaomi.mirror` | Yöntem genel ve içinde izin kontrolü yok, ama etkisi sahip koşuluna bağlı; **denenmedi**, sistem ayarını değiştireceği için bilerek bırakıldı. |
| **AppContinuity listeleri** (`isInterceptList`, `isContinuityNotRelaunch`, `isAccessibilityNotRelaunch`…) | Paket/etkinlik bulut listesinde ya da manifestte `miui.continuity.policy` meta verisi | **Hayır.** Listeler bulut verisi (`CloudSettings` sağlayıcısı `CLOUD_SETTINGS_PROVIDER` izni ister; shell reddedildi). Meta veri uygulamanın manifestinde. |
| `Flags.handleAllConfigChanges` + `CONFIG_RESOURCES_UNUSED` | Uygulama manifestte bildirmeli | Hayır; ayrıca `aflags`/`device_config` listesinde bayrak görünmedi. |

Diğer elenen yol: **görev düzeyinde geçersiz kılma** (`WindowContainerTransaction`). `WindowOrganizerController.CONTROLLABLE_CONFIGS = 0x20003c00` (pencere, ekran boyutu, en küçük genişlik, yoğunluk, yerleşim yönü); `touchscreen` ve `colorMode` bu kümede **yok**.

## 6. Kapsül (ikiz uygulama / sanal uygulama) fikri

Bulgular, diğer oturumun değerlendirmesini destekliyor: kapsül, ikisini de ("hangi bayrak?" sorusunun cevabı `touchscreen` + `colorMode`) kapsülün kendi vekil etkinliğinde yutarak çözer; sistem tarafında çözüm yok. Maliyeti ve riskleri o değerlendirmedeki gibi (ayrı uygulama verisi, bankacılık/DRM kırılması, güven modeli, her Android sürümünde bakım). Bu araştırma onu tek seçenek yapmıyor: relaunch yalnız bildirmeyen uygulamalarda ve zaten durum geri yüklemesi (medya, CDP sayfa yeri) var.

## 7. Yapılabilecekler (karar sizin)

1. **Hangi uygulama kesintisiz geçer** bilgisini ürüne taşımak: daemon zaten `configChanges` okuyor (`task_density_info`); "yapısal relaunch" (dokunma/renk eksik mi) tahmini arayüzde önceden gösterilebilir ve ön-iniş kararına girer (çift relaunch önleme zaten bu mantıkta).
2. Tek bit eksik uygulamalar (örnek: YouTube Music yalnız `COLOR_MODE`) için **uygulama durum geri yükleme** kapsamını genişletmek (medya konumu zaten var).
3. Root'lu bir cihazda (uid 0) sahip doğrulaması atlanır; `com.xiaomi.mirror` sahipliğiyle ekran oluşturmak teorik olarak World Circulate'i açar. **Doğrulanmadı**, kullanıcı cihazları rootlu değil ve Xiaomi kimliğini taklit etmek hoş bir yol olmaz; yalnız not.
4. Sunucu tarafı ile hiçbir şey çözülmüyorsa seçenek **kapsül** ya da şimdiki "en hafif kademede kal + durumu geri yükle" yaklaşımıdır.

## 8. Yeniden üretme

```
python tools/handoff-config-probe/probe.py                    # ekran farkı + açık etkinliklerin configChanges'i + tahmin (salt okunur)
python tools/handoff-config-probe/probe.py --decode 0x2805d08 # bir wm_relaunch maskesini adlandır
python tools/handoff-config-probe/probe.py --scan-rom         # bu ROM'da kancaların izi var mı (jar'ları çeker, salt okunur)
python tools/handoff-config-probe/probe.py --experiment WIN   # DEĞİŞTİRİR: pencereyi telefona aktarır, maskeyi yakalar, geri alır
```

Bytecode çözümleme: `adb pull /system_ext/framework/miui-services.jar` (ve `/system/framework/services.jar`, `framework.jar`, `miui-framework.jar`), `unzip classes*.dex`, Android SDK `build-tools/36.0.0/dexdump -d` ile şu yöntemler okundu: `Configuration.diff`, `MiuiConfiguration.diff` / `diffMiuiConfiguration`, `ActivityRecord.shouldRelaunchLocked` / `getConfigurationChanges`, `ActivityRecordImpl.getRelaunchFlag` / `handleConfigChanges` / `shouldCarMirrorNotRelaunch`, `TaskStubImpl.isWorldCirculate` / `getOwnerPackageName`, `DisplayContent.computeScreenConfiguration`, `DisplayInfo.isHdr` / `isWideColorGamut`, `VirtualDisplayDevice.getDisplayDeviceInfoLocked`, `DisplayManagerService.validatePackageName`, `WindowOrganizerController.CONTROLLABLE_CONFIGS`.

Başka bir HyperOS sürümünde sonuçlar değişebilir; `--scan-rom` o ROM'da kancaların var olup olmadığını denetler.
