# Arka uç incelemesi: `device/` ve `windows/`

**Tarih:** 2026-12-10
**Kapsam:** `backend/app/device` ve `backend/app/windows` altındaki 69 dosyanın tamamı (24.628 satır), satır satır okundu.
**Yapılmayanlar:** Kod değiştirilmedi. Testler çalıştırılmadı. Telefonda deneme yapılmadı. Bulgular koddan çıkarıldı.

---

## 1. Kısa özet

Kod tabanı sağlam bir mühendislik gösteriyor. Kararlar telefonda ölçülmüş ve gerekçeleri yazılmış. Hatalar yutulup uygulama çökmesin diye dikkat edilmiş.

Asıl sorun tek bir cümle: **aynı iş birkaç yerde yapılıyor ve kuralı tek yerde zorlayan bir sahip yok.** Bu yüzden bir yerde düzeltilen şey diğerinde eski haliyle kalıyor. Aşağıdaki hataların yarısı bu kökten çıkıyor.

| Alan | Not | Neden |
|---|---|---|
| Dayanıklılık (hata yutma, zaman aşımı) | İyi | Neredeyse her telefon çağrısının yedek yolu ve süresi var |
| Sonucun doğru bildirilmesi | Zayıf | Başarısız işlem bazı yerlerde "başarılı" diye dönüyor |
| Tek sahiplik | Zayıf | Pencere durumu, yayın ayarı ve uygulama başlatma dağınık |
| Katmanlar | Orta | `device` katmanı `windows` katmanını içe aktarıyor |
| Dosya boyutu | Orta | Dört dosya 1.400 satırın üstünde, bir fonksiyon yaklaşık 580 satır |
| Belgeleme | İyi, yer yer bayat | Yorumlar çok değerli, birkaçı artık yanlış |

**Önce yapılacak beş şey:** H1, H2, H3, H5, H7.

---

## 2. Gerçek hatalar

Önem sırasıyla. "Efor" kaba tahmindir.

### H1. Başarısız "Telefona aktar" başarılı bildiriliyor (Yüksek)

**Ne oluyor:** Görev telefona taşınamazsa yalnızca uyarı yazılıyor ([handoff_manager.py:823](backend/app/windows/handoff_manager.py#L823)) ve akış devam edip `handoff_to_phone = True` diyor. Daha büyük bir hata olursa da `except` bloğu onu yutuyor ([handoff_manager.py:982](backend/app/windows/handoff_manager.py#L982)). Ardından `handoff_to_phone()` bayrağı yine `True` yapıyor, "telefonunuza aktarıldı" olayını yolluyor ve `True` döndürüyor ([handoff_manager.py:1016](backend/app/windows/handoff_manager.py#L1016)).

**Örnek:** Telefon o anda yanıt vermiyor. Ekranda "telefonunuza aktarıldı" yazıyor, ama uygulama hâlâ bilgisayardaki sanal ekranda. Pencere "telefonda" sayıldığı için davranışı da yanlış oluyor.

**Çözüm:** `_execute_to_phone` bir sonuç döndürsün (başarılı veya neden başarısız). Bayrak ve olay yalnızca başarıda yazılsın. Başarısızlıkta arayüze hata olayı gitsin.
**Efor:** yarım gün, testleriyle.

### H2. Workspace'te X uygulamayı öldürüyor, normal pencerede öldürmüyor (Yüksek, karar gerekiyor)

**Ne oluyor:** Normal pencerede X, uygulamayı telefonun arka planında canlı bırakıyor (`CLOSE_KEEPS_APP`). Workspace üyesinde ise `am force-stop` çalışıyor ([eco_workspace.py:1372](backend/app/windows/eco_workspace.py#L1372)).

**Örnek:** Workspace'te yarım yazılmış bir mesaj veya duraklatılmış bir video varken X'e basılırsa kaybolur. Aynı uygulama tek pencerede açık olsaydı kalırdı.

**Çözüm:** Kapatma kuralı tek fonksiyonda olsun, iki yol da onu çağırsın. Workspace'in bilerek öldürmesi isteniyorsa bu ayar adı ve yorumla açıkça yazılsın.
**Karar:** Workspace'te X uygulamayı canlı bırakmalı mı?
**Efor:** yarım gün.

### H3. Yarıda kalan açılış "hazırlanıyor" bayrağını açık bırakıyor (Orta)

**Ne oluyor:** Telefonda zaten açık olan bir uygulama pencereye alınırken `stealth_phase = True` yazılıyor. Bayrak yalnızca ana yolda kapanıyor ([window_lifecycle_coordinator.py:459](backend/app/windows/window_lifecycle_coordinator.py#L459)). Ekran numarası bulunamazsa erken `return` ([:358](backend/app/windows/window_lifecycle_coordinator.py#L358)) veya genel hata bloğu ([:511](backend/app/windows/window_lifecycle_coordinator.py#L511)) bayrağı kapatmıyor.

**Sonuç:** `AppPresenceMonitor` bu pencereyi kalıcı olarak muaf tutuyor. Uygulama telefonda kapatılsa bile pencere hiç kapanmıyor.

**Çözüm:** Bayrak `try/finally` içinde kapatılsın.
**Efor:** bir saat.

### H4. Bağlantıyı kesince arkada bir yeniden bağlanma görevi yaşamaya devam ediyor (Orta)

**Ne oluyor:** `on_connection_lost` görevi başlatıp bırakıyor ([connection_supervisor.py:311](backend/app/device/connection_supervisor.py#L311)). `stop()` yalnızca izleme döngüsünü iptal ediyor ([:101](backend/app/device/connection_supervisor.py#L101)).

**Örnek:** Kablo çıktı, kullanıcı hemen "Bağlantıyı kes" dedi. Bir iki saniye sonra bu görev telefonu bulursa pencereleri yeniden kurmaya ve "yeniden bağlandı" demeye çalışabilir.

**Çözüm:** Görev bir alanda tutulsun, `stop()` onu da iptal etsin.
**Efor:** bir saat.

### H5. Gerçek mesaj bildirimleri sessizce gizleniyor (Orta)

**Ne oluyor:** Sistem gürültüsünü elemek için yazılan metin filtreleri **bütün uygulamaların** başlık ve gövdesine uygulanıyor ([notification_parser.py:185-191](backend/app/device/notification_parser.py#L185)).

**Örnek:** Biri WhatsApp'tan "please don't stop the app" veya "usb debugging açık mı?" yazarsa bildirim hiç görünmez.

**Çözüm:** Bu filtreler yalnızca sistem paketlerine (`android`, `com.android.systemui`, bağlantı servisleri) uygulansın.
**Efor:** bir saat.

### H6. "Okundu" işareti bir sonraki eşitlemede siliniyor (Orta)

**Ne oluyor:** `mark_read` nesnede `read = True` yapıyor. Sonraki taramada nesne, telefondan yeni ayrıştırılan ve `read = False` olan kopyayla değiştiriliyor ([notification_service.py:472](backend/app/device/notification_service.py#L472)).

**Çözüm:** İçerik aynıysa `read` değeri eskisinden taşınsın.
**Efor:** bir saat.

### H7. Günlüklere tam adres ve sekme başlığı yazılıyor (Orta, gizlilik)

**Ne oluyor:** Projenin kendi kuralı net: [privacy.py](backend/app/privacy.py) "adres yalnızca site adına indirilir" diyor. Şu satırlar bunu çiğniyor:
- [cdp_refresher.py:880](backend/app/windows/cdp_refresher.py#L880): iki adres, ilk 80 karakter.
- [cdp_refresher.py:903](backend/app/windows/cdp_refresher.py#L903): sekme başlığı.
- [cdp_refresher.py:2061](backend/app/windows/cdp_refresher.py#L2061): yeni sekme adresi.

**Örnek:** Arama sorgusu veya adresteki oturum anahtarı, hata bildirimiyle paylaşılan günlüğe girebilir.

**Çözüm:** Üç yerde de `host_only()` kullanılsın, başlık yazılmasın. Bir test, bu modülde ham `url` yazılmadığını denetlesin.
**Efor:** bir saat.

### H8. Workspace pencereleri kullanıcının kalite ayarını yok sayıyor (Orta)

**Ne oluyor:** Normal pencere açılırken kullanıcının fps, bit hızı, DPI ve codec ayarı okunuyor. Şu yollar ise kod içindeki varsayılanları kullanıyor:
- Workspace'in paylaşımlı ekranı: [eco_workspace.py:418-428](backend/app/windows/eco_workspace.py#L418)
- "Workspace'ten çıkar" penceresi: [task_teleporter.py:90-103](backend/app/windows/task_teleporter.py#L90)
- Workspace üyesi kaydı: [window_manager.py:1349](backend/app/windows/window_manager.py#L1349)

**Örnek:** Ayarlarda 30 fps ve H.264 seçili. Workspace yine varsayılan fps ve `auto` codec ile açılıyor. (Workspace tuvalinin DPI'si bilerek sabit olabilir. fps, bit hızı ve codec için böyle bir gerekçe görmedim.)

**Çözüm:** T3'teki tek "yayın profili" fonksiyonu.
**Efor:** yarım gün.

### H9. "Başarılı" günlüğü işlem başarısızken de yazılıyor (Düşük)

`refresh_browser_layout_inplace` sayfaya gönderdiği betik hata verse de `True` döndürüyor ve "0 state kaybı, 0 sapma" yazıyor ([cdp_refresher.py:852-905](backend/app/windows/cdp_refresher.py#L852)). Hata ayıklarken yanıltır. Yanıt kontrol edilsin.

### H10. Sekme yeniden yüklenirken kapatılırsa aktarım 4 saniye bekliyor (Düşük)

`Target.detachedFromTarget` yalnızca üç küme temizliyor ([cdp_refresher.py:2021](backend/app/windows/cdp_refresher.py#L2021)). `reloading`, `initial` ve zamanlayıcılar kalıyor, izleyici "hazır" durumuna hiç geçmiyor.

### H11. `adb` çağrılarında iki küçük açık (Düşük)

[adb.py:183](backend/app/device/adb.py#L183): iptal edilen görev `adb` sürecini öldürmüyor. Ayrıca `adb` bulunamazsa `AdbError` yerine `FileNotFoundError` fırlıyor, yani çağıranların yakalama blokları bunu kaçırıyor.

### H12. Tek hatada kalıcı yanlış cevap (Düşük)

`is_miui_or_hyperos` geçici bir okuma hatasında `False` değerini önbelleğe yazıyor ([android_shell.py:434](backend/app/device/android_shell.py#L434)). Oturum boyunca telefon Xiaomi değilmiş gibi davranılır. Hata durumunda önbelleğe yazılmasın.

### Doğrulanması gereken: küçültmek "telefonda" bilgisini siliyor

Küçültme sırasında `handoff_to_phone = False` yazılıyor, hem arka uçta ([budget_reallocator.py:58](backend/app/windows/budget_reallocator.py#L58)) hem ön yüzde (`lifecycleSlice.js`, `minimizeWindow` ve `restoreWindow`). İki tarafta da olduğu için bilerek yapılmış olabilir. Fakat görev telefonda kalıyor ve pencere geri açılınca boş ekran gösterebilir. Bu, `task_locus.py` dosyasının "konumu `handoff_to_phone` belirler" kuralıyla çelişiyor.

**Deneme:** Pencereyi telefona aktar, küçült, geri aç. Boş görüntü geliyorsa hata.

---

## 3. Tek yönetim sorunları

Bunlar `main.py`'deki beş servis listesiyle (önceki rapordaki D1) aynı türden.

### T1. "Uygulama şu an nerede?" bilgisini herkes yazıyor

**Şu an:** `handoff_to_phone` dört dosyada **11 ayrı yerden** yazılıyor: `deep_navigator.py` (üstelik `device` katmanında), `budget_reallocator.py`, `handoff_manager.py`, `task_teleporter.py`. `display_id`, `stealth_phase` ve `workspace_id` da dışarıdan atanıyor.

**Sonucu:** H1, H3 ve küçültme sorunu bunun ürünü.

**Öneri:** Durumu yalnızca tek sınıf değiştirsin:

```python
transitions.moved_to_phone(session)      # bayrak, olay, ses, izleyici: hepsi burada
transitions.returned_to_desktop(session)
with transitions.preparing(session):     # stealth_phase; finally ile her yolda kapanır
    ...
```

### T2. Pencere kaydı üç yerde kuruluyor, birkaç yerde siliniyor

**Şu an:** `WindowSession` üç ayrı yerde elle oluşturuluyor. `window_manager.py` ve `eco_workspace.py` tabloya doğrudan ekleyip siliyor. Kapatmada üç ayrı dal var (çapa, Workspace üyesi, normal) ve her biri farklı temizlik yapıyor.

**Sonucu:** H2 bu ayrımdan doğdu. Yeni bir temizlik adımı eklendiğinde üç dalı da hatırlamak gerekiyor.

**Öneri:** `create_session(...)` ve `release_session(window_id, reason)`. Pencereye bağlı her parça `release` olayına abone olsun. `SessionTable.subscribe` bunun yarısını zaten yapıyor.

### T3. Yayın ayarı beş ayrı yerde seçiliyor

**Şu an:** Açma, yeniden boyutlandırma, "ayarları uygula", Workspace ve çıkarma yolları fps, bit hızı, DPI ve codec'i kendileri hesaplıyor.

**Öneri:** `spawn_profile.py` zaten "tek tanım" için var. `StreamProfile.resolve(project, settings, w, h)` oraya eklensin ve Workspace ile popout da `spawn_window_server` kullansın.

### T4. Uygulama dört farklı yolla başlatılıyor

| Yol | Nerede |
|---|---|
| `monkey -p ... LAUNCHER` | `handoff_manager`, `window_lifecycle_coordinator`, `deep_navigator` |
| `am start` | `android_shell`, `deep_navigator`, `density_reconciler`, `eco_workspace` |
| scrcpy `START_APP` | `window_manager` (4 yer), `app_presence`, `coordinator`, `spawn_profile` |
| daemon `start_freeform` | `eco_workspace` |

Başlatıcı bileşenini bulma da iki kez yazılmış ve farklı ayrıştırıyor: `android_shell.resolve_package_component` ilk satırı, `deep_navigator._resolve_default_launcher_activity` son satırı alıyor.

**Öneri:** `AppLauncher.start(package, display, mode)`. Yöntem seçimi ve yedek sırası tek yerde olsun.

### T5. "Bu uygulamanın görevi nerede?" merdiveni tekrarlanıyor

"Önce şu ekranda ara, bulamazsan her yerde ara" mantığı koordinatörde, Workspace'te, ışınlayıcıda ve aktarımda ayrı ayrı yazılmış. Yardımcı fonksiyon bildirimle ilgili bir modülde (`deep_navigator`) duruyor. Testler onu yamaladığı için **26 yerde** fonksiyon içinde içe aktarılıyor.

**Öneri:** `device/task_locator.py`. Testler modül özniteliğini yamalasın, içe aktarmalar dosya başına dönsün.

### T6. `dumpsys` görev çıktısı iki ayrı ayrıştırıcıyla okunuyor

`task_windowing._task_block` ve `eco_workspace.py` içindeki kendi düzenli ifadeleri ([eco_workspace.py:689-717](backend/app/windows/eco_workspace.py#L689)) aynı bloğu arıyor. HyperOS çıktısı değişirse biri düzelir, öteki bozuk kalır.

### T7. Tarayıcı (CDP) kodunda tekrar

- Soket adresi yeniden yazımı 6 kez.
- `result.result.value` okuma yaklaşık 12 kez, ardından 4 kez aynı JSON deneme bloğu.
- `/json` uçlarını çekme 3 yerde (`cdp_refresher` ve `web_inspector`).
- Modül dışındaki fonksiyonlar izleyicinin özel alanlarına (`_adb`, `_serial`, `_socket_name`) erişiyor.

**Öneri:** `_local_ws()`, `_eval_value()`, `_fetch_json()` ve `watcher.restart(mode=..., dpr=...)`.

### T8. Daemon istemcisinde kimlik temizleme dört farklı

[device_daemon_client.py](backend/app/device/device_daemon_client.py) içinde görev numarası için: `int()` (hata fırlatır), rakam süzme, `isdigit` kontrolü ve ham ekleme. `get_task_geometry` süzme boş kalırsa ham metne geri dönüyor ([:990](backend/app/device/device_daemon_client.py#L990)). "Bağlı değil / jar eski" bloğu da 8 kez tekrarlanıyor.

**Öneri:** Tek `_ids(task, display)` doğrulayıcısı ve tek `_unsupported()` yanıtı. Önceki rapordaki G4 de bununla kapanır.

### T9. "Bu telefon kablosuz mu?" 10'dan fazla yerde ayrı soruluyor

`":" in serial` kuralı `main.py`, `device_manager.py`, `api` ve `fs` içinde tekrarlanıyor. mDNS seri numaralarında (`adb-…_adb-tls-connect._tcp`) iki nokta yok. Yalnızca `fs/thumbs.py` bunu ayrıca denetliyor.

**Örnek:** mDNS ile bağlanan kablosuz telefon bazı ekranlarda "USB" görünebilir.

**Öneri:** `device/transport.py` içinde `is_wireless(serial)`.

### T10. Üç "kiralama" aynı kalıbı ayrı ayrı uyguluyor

`phone_awake`, `freeform_caption` ve `multi_audio_focus`: "gerektiğinde aç, bırakırken geri al". Zamanla ayrışmışlar. Birinde yalnızca devredeyse geri alınıyor, birinde bekleme süresi duvar saatiyle (`time.time`) ölçülüyor, bu yüzden bilgisayar saati değişince bozulur.

**Öneri:** Ortak `DeviceLease` tabanı. `PhoneFootprint` ile birlikte "telefonda neyi değiştirdik" sorusunun tek cevabı olur.

### T11. Katman yönü ters

`device` katmanı `windows` katmanını içe aktarıyor: `deep_navigator` (üç modül), `phone_footprint` (`transition_gate.MARKER`), `capability_probe` (`display_limits`).

**Kural:** `windows → device` olabilir, tersi olmamalı. Ortak sabitler `device`'a insin, `deep_navigator`'ın pencereyle ilgili yarısı `windows`'a çıksın.

---

## 4. Yapısal borç: büyük parçalar

| Parça | Boyut | Sorun |
|---|---|---|
| `cdp_refresher.py` | 2.274 satır | JavaScript kütüphanesi, ölçüm, yenileme ve izleyici tek dosyada |
| `BrowserTabAutoAttachWatcher._run` | ~580 satır | İç içe ~19 fonksiyon ve sekme başına tutulan 10'dan fazla ayrı sözlük/küme |
| `window_manager.py` | 2.163 satır | ~12 parçayı kuruyor, parçalar geri çağrılarla ona bağlı (döngü) |
| `device_daemon_client.py` | 1.609 satır | Bağlantı, olaylar ve onlarca komut tek sınıfta |
| `_execute_to_phone` | ~300 satır | H1'in gözden kaçmasının nedeni |
| `session_reconfigure._resize` | ~240 satır | Çok sayıda dal |
| `coordinate_window_lifecycle` | 19 parametre | Bir bağlam nesnesi istiyor |

**`cdp_refresher` için önerilen bölme:**

```
windows/cdp/
  page_scripts.py   (JavaScript; cdp_locator ile birlikte)
  session.py        (port yönlendirme, soket, komut gönderme)
  variants.py       (mobil/masaüstü karşılaştırma ve önbellek)
  refresh.py        (yakala, yerinde yenile, yumuşak yenile)
  watcher.py        (sekme başına TabState nesnesi)
  registry.py       (pencere yeri ve izleyici kaydı)
```

Bu sözlükler yerine sekme başına tek `TabState` olunca H10 kendiliğinden çözülür: sekme gidince nesne silinir.

**Sıra uyarısı:** Bölme işi davranış değiştirmeden, tek başına bir commit olarak yapılmalı. Hata düzeltmeleriyle karıştırılmamalı.

---

## 5. Ölü ve fazla kod

| Ne | Durum |
|---|---|
| `windows/app_continuity.py` (673 satır) | Hiçbir yerden içe aktarılmıyor. Silinirse `logging_config.py:125` de güncellenmeli |
| `WindowManager.is_window_at_root` | Çağıranı yok |
| `android_shell.sync_display0_focus` | Gövdesi `pass`, ama aktarımdan hâlâ çağrılıyor |
| `AppRuntimeProfile.webview_count`, `has_web_engine` | Hep 0 / `is_browser_cdp` ile aynı |
| `web_inspector._resolve_cdp_socket`, `resource_budget.smooth_fps_transition` | Yalnızca testler kullanıyor |
| `network_utils` | PowerShell ile ağ geçidi okuma; `network_assessment` zaten yönlendirme ayrıştırıyor |

**Tahmin:** yaklaşık 800 satır silme, buna ek olarak T maddelerinden 350-500 satır sadeleşme.

**Bayat yorumlar:**
- [config.py:317](backend/app/config.py#L317) "oynayan uygulama duraklatılır" diyor. Kod bilerek duraklatmıyor.
- `task_teleporter.py` var olmayan `_execute_reverse_stealth` fonksiyonuna atıf yapıyor.
- `refresh_browser_layout_inplace` açıklaması "önbelleği temizler" diyor, temizlemiyor.

---

## 6. İyi olanlar (örnek alınmalı)

Ekip doğru kalıbı biliyor. Aşağıdakiler yukarıdaki önerilerin zaten projede çalışan hali:

- `resize_gate.py`, `dpi_policy.py`, `display_limits.py`, `display_ids.py`, `mirror_packages.py`: **tek kural, tek dosya**, gerekçesi yazılı.
- `spawn_profile.bring_up_server`: başlatma sırası ve hata temizliği tek yerde.
- `transition_gate.py`: telefon ayarını geçici değiştirip, süreç çökse bile geri alan örnek tasarım.
- `app_restart.py`, `app_presence.py`: sonuç istenmekle kalmıyor, doğrulanıyor. H1 ve H9 için model bunlar.
- `density_reconciler.py`: paket adına bakmadan süreç kimliğiyle karar veriyor.
- `daemon_auth.py` karşılıklı doğrulama, `display_power.py` (aç/kapa yerine hedef durum), `adb_setup.py` (özet doğrulama ve zip koruması).

---

## 7. Önerilen sıra

| Faz | İçerik | Tahmini süre |
|---|---|---|
| 0 | H1, H3, H4, H5, H6, H7, H11, H12; H2 için karar | 1-2 gün |
| 1 | Ölü kod silme, T8, T9, bayat yorumlar | 1 gün |
| 2 | T4, T5, T6, T3 (H8 burada kapanır) | 2-3 gün |
| 3 | T1 ve T2: durum ve oturumun tek sahibi | 3-4 gün |
| 4 | `cdp` paketine bölme (T7, H10), uzun fonksiyonlar, T10, T11 | 3-5 gün |

Her fazdan sonra `pytest` ve telefonda kısa bir duman testi: aç, boyutlandır, aktar, geri al, kapat.

**Faz 3 en riskli olanı.** Önce Faz 0'daki her hata için bir test yazılırsa, taşıma sırasında davranışın bozulup bozulmadığı görülür.

---

## 8. Sınırlar ve doğrulanmayanlar

- Hiçbir bulgu telefonda yeniden üretilmedi. H1, H2, H3 ve H6 koddaki akıştan açıkça okunuyor, yine de testle kanıtlanmalı.
- `deep_navigator.py:235` `monkey --display` kullanıyor. `monkey`'nin bu seçeneği tanımadığını düşünüyorum, ama **doğrulamadım**.
- Küçültme sorunu (bölüm 2 sonu) bilerek yapılmış olabilir.
- `api/`, `main.py`, `telemetry/`, `fs/`, `audio/`, `storage/` bu turun dışında. Güvenlik tarafı [GUVENLIK_VE_SADELESTIRME_RAPORU.md](GUVENLIK_VE_SADELESTIRME_RAPORU.md) içinde.
