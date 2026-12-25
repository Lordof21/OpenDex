"""Global project settings domain models."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator


class ProjectSettings(BaseModel):
    @model_validator(mode="before")
    @classmethod
    def _from_the_old_close_switch(cls, data):
        """`adb_tcpip_auto_close` was an on/off switch: off meant "leave the port open", on is now "ask"."""
        if isinstance(data, dict) and data.get("adb_tcpip_auto_close") is False and "adb_tcpip_on_exit" not in data:
            return {**data, "adb_tcpip_on_exit": "keep"}
        return data

    dynamic_resolution_enabled: bool = True   # "Gerçek çözünürlük iste": açık varsayılan
    resolution_mode: Literal[
        "dynamic", "dynamic_fit", "dynamic_fix", "phone_scale",
        "1080p", "tablet", "2k", "2.5k",
        "fixed_1080p", "fixed_1200p", "fixed_1440p", "fixed_1600p"
    ] = "dynamic_fix"   # genel varsayılan: dinamik fix (tam oturtma)
    video_fit_mode: Literal["contain", "fill", "cover"] = "contain"
    screen_off_while_mirroring: bool = False
    enable_audio: bool = True
    # Bounds: these numbers become scrcpy server options and `wm density`; an absurd value used to be accepted and
    # then fail on the phone, or make a virtual display unusable.
    max_fps: int = Field(60, ge=1, le=240)
    video_bit_rate: int = Field(8_000_000, ge=1, le=500_000_000)
    max_size: int = Field(1280, ge=0, le=8192)          # 0 = dynamic (no cap)
    custom_dpi: int = Field(0, ge=0, le=1200)           # 0 = auto
    target_dp: int = Field(0, ge=0, le=4000)            # 0 = auto
    ambient_backdrop: bool = True
    audio_codec: Literal["raw"] = "raw"                 # "opus" was offered once and never worked: read as raw
    custom_encoder_limit: int = Field(0, ge=0, le=64)   # 0 = probed value
    header_hover_mode: bool = False
    dp_lock_enabled: bool = False
    # Ses çıkışı = uygulamaların varsayılan rotası: "phone" Telefon, "pc" DeX, "both" İkisi (uygulama başına rotayla aynı
    # sözlük). Eski kayıtlardaki "laptop"/"dual" okunurken çevrilir.
    audio_output_mode: Literal["pc", "phone", "both"] = "pc"
    # "İkisi" rotasında telefon ve DeX aynı anda duyulur (ortak zaman çizgisi, bkz. streams/app_audio.py). Bu, kulakla yapılan
    # İNCE AYARdır: + telefonu geciktirir, − öne alır (ms).
    audio_sync_offset_ms: int = Field(0, ge=-300, le=500)
    # Telefonun "çoklu uygulama sesi" (birden çok uygulama aynı anda çalar; Android normalde öncekini durdurur) — bkz.
    # device/multi_audio_focus.py. "ask" (varsayılan): yalnız kullanıcı onayladığında, o oturum için. "always": OpenDeX'in
    # pencereleri açıkken kendiliğinden. "never": hiç uygulanmaz. Her durumda son pencere kapanınca telefon eski hâline döner.
    multi_audio_focus_policy: Literal["ask", "always", "never"] = "ask"
    enable_flex_display: bool = False
    video_codec: Literal["auto", "h265", "h264", "av1"] = "auto"
    pixel_perfect_dpr: bool = True
    # "Anında Boyutlandır": bırakıldığı an pencere yeni kutusuna geçer, yeni
    # çözünürlükteki ilk kare gelene kadar eski kare yeni kutuda mevcut sığdırma kipiyle görünür. Kapalı (varsayılan):
    # pencere ilk yeni kare gelene kadar başlangıç kutusunda tutulur, hedef kesikli önizlemeyle gösterilir.
    resize_instant_apply: bool = False
    sharpening_mode: Literal["off", "adaptive", "ultra"] = "adaptive"
    stealth_dpi_enabled: bool = True
    # Bir uygulamanın SÜRECİ yoğunluk (DPI) değişimini yaşadıysa (telefondan sanal ekrana taşıma, canlı DPI, telefona
    # dönüş) uygulama arayüzünü yeni yoğunlukta yeniden kurmaya zorlanır — YouTube gibi arayüzünü doğum yoğunluğunda
    # dondurabilen uygulamalar için. Kapatılırsa hiçbir şey yenilenmez/öldürülmez (bkz. windows/density_reconciler.py).
    density_refresh_enabled: bool = True
    # Yenileme yöntemi. Kapalı (varsayılan): uygulama yoğunluk değişiminden sonra kendini yeniden kurduğunu (ya da Android'in
    # onu yeniden kurduğunu) sistem olay günlüğünde kanıtlıyorsa ek bir şey yapılmaz; kanıtlayamayan uygulamanın süreci durum
    # korunarak yeniden başlatılır. Açık: kanıt aranmaz, süreç her seferinde yeniden başlatılır — kendini yeniden kurup yine de
    # yoğunluğu süreç düzeyinde tutan bir uygulama için. Medya oturumu olan (oynayan ya da duraklatılmış) uygulamanın süreci
    # hiçbir durumda otomatik öldürülmez.
    density_refresh_hard: bool = False
    # PC'den "Telefona Aktar": yoğunluk değişimi telefonda değil, PC penceresinin perdesi arkasında sanal ekranda yaşanır
    # (ön-iniş: sanal ekran telefonun boyutuna ve yoğunluğuna çekilir, uygulama orada uzlaştırılır, görev ondan sonra taşınır).
    # "auto": yapılır — ekranı hem ön-inişte hem taşımada yeniden kurulacak bir uygulama dışında (iki yeniden kurulum, sayfa
    # kaybı: handoff_manager._rebuilt_on_landing_and_move). "on": o kural sorulmaz, her uygun aktarımda yapılır (yeniden kurulumu
    # kaldırabilen bir uygulamanın düzen değişimi perdenin arkasında kalsın). "off": hiç yapılmaz; taşıma boyut + yoğunluk
    # değişimini tek adımda taşır, uzlaştırma telefonda çalışır. Bir pencere kendi seçimini aktarım isteğiyle gönderebilir (özel >
    # genel). `density_refresh_enabled` kapalıysa ön-iniş de yapılmaz (uzlaştıracak bir şey yok).
    handoff_prelanding: Literal["auto", "on", "off"] = "auto"
    # Kullanıcının Control Center'dan seçtiği varsayılan pencereleme
    # davranışı (Karar: Hibrit Pencereleme Faz 1). Pencere başına manuel
    # tomurcuklama/dock (TitleBar eylemi) bunu HER ZAMAN geçersiz kılabilir;
    # bu sadece "yeni bir pencere nereye doğsun" varsayılanıdır.
    windowing_mode: Literal["eco", "independent", "hybrid_auto"] = "hybrid_auto"
    # Cihaz Bağlantı Planı §3.3: bu bilgisayarda başarıyla bağlanan cihazlar
    # known_devices tablosuna kaydedilsin mi (tek tık yeniden bağlanma için)?
    # Kapatmak SADECE bu listeyi etkiler — telefon tarafındaki Kablosuz Hata
    # Ayıklama güvenini SİLMEZ (paylaşılan bilgisayar senaryosu).
    remember_devices: bool = True
    # Telefonun USB işlevini "veri yok"ta tutar. Kablo takılı değilken bile ekran kilidi aç/kapa USB işlevini değiştirir, bu da
    # adbd'yi yeniden başlatır ve daemon + ekran akışlarını öldürür (bkz. device/usb_stability.py). Kapalıysa telefona dokunulmaz.
    usb_stability_guard: bool = True
    # Kablosuz hata ayıklama ile eşleştirilmiş TEK telefon ağda görününce kendiliğinden bağlan (wireless/auto_connect.py).
    # Şifresiz 5555 kapısına hiçbir zaman kendiliğinden bağlanılmaz; kullanıcı bağlantıyı kestiyse de denenmez.
    auto_connect_wireless: bool = True
    # OpenDeX'in telefonda değiştirdiği genel ayarlar (device/phone_footprint.py): iz kimliği → "auto" (OpenDeX yönetsin,
    # varsayılan) | "system" (dokunma; OpenDeX'in yazdığı değer silinir, telefon kendi varsayılanına döner). Eksik kimlik "auto".
    phone_footprint: dict[str, Literal["auto", "system"]] = Field(default_factory=dict)
    # `adb tcpip 5555` şifresiz bir kapı açar (aynı ağdaki herkes bağlanmayı deneyebilir). OpenDeX'in KENDİ açtığı kapı oturum
    # bitince ne olsun: "ask" (varsayılan) "Bağlantıyı kes"te ve uygulamadan çıkışta sorulur; soracak arayüz yoksa (arka uç
    # tek başına kapanıyor, USB'ye geçiş sonrası artık kalmış kapı) kapatılır. "close" sormadan kapatır (`adb usb`).
    # "keep" açık bırakır. Eşleştirme koduyla bağlanan oturumlara dokunulmaz.
    adb_tcpip_on_exit: Literal["ask", "close", "keep"] = "ask"
    # PC kilitlenince ya da uyuyunca: pencerelerin görüntüsü durur, PC'deki ses susar; açılınca kaldığı yerden sürer.
    pause_when_locked: bool = True
    # Telefon uygulamaları Başlat menüsüne yazılsın mı (Windows araması oradan okur). Yazan ve kaldıran: masaüstü uygulaması.
    windows_search_apps: bool = False
    # Telefona gelen bildirimler Windows bildirimi olarak da gösterilsin mi (masaüstü uygulaması); gizliyken yalnız uygulamanın adı yazar.
    windows_notifications: bool = False
    windows_notifications_hide_content: bool = False
    # Hangi bildirimler bilgisayarda çıkar: "all" hepsi, "important" yalnız mesaj/arama/alarm/doğrulama kodu, "off" hiçbiri. Genel seçim,
    # kendi seçimi olmayan uygulamalar içindir; `_apps` paket → düzey ve genel seçimin önüne geçer.
    windows_notifications_level: Literal["all", "important", "off"] = "important"
    windows_notifications_apps: dict[str, Literal["all", "important", "off"]] = Field(default_factory=dict)
    # Panik tuşu (her yerden): OpenDeX pencerelerini gizler, sesi susturur, görüntüyü durdurur; yeniden basınca geri getirir.
    panic_hotkey: Literal["off", "ctrl_alt_shift_h", "ctrl_shift_f12"] = "ctrl_alt_shift_h"
    # OpenDeX'i her yerden öne getiren / gizleyen tuş.
    show_hotkey: Literal["off", "ctrl_alt_shift_o", "ctrl_shift_f11"] = "ctrl_alt_shift_o"
    # Pano — arayüzde: Kapalı / Otomatik / Bağlantı öner.
    #   "manual" (Kapalı): kendiliğinden hiçbir şey okunmaz; yalnız düğmeye basınca okur ve yazar.
    #   "auto" (Otomatik): iki tarafta en son kopyalananı ötekine geçirir.
    #   "links" (Bağlantı öner, varsayılan): telefonda kopyalanan şey okunur; https bağlantı değilse HEMEN atılır, bağlantıysa yalnız
    #   ilgili pencerenin başlığında ve Hub'ında "PC'de aç" diye önerilir. PC panosuna HİÇBİR ŞEY yazılmaz.
    # Ayarı daha önce kaydedilmiş kullanıcıda kayıtlı değer geçerlidir; varsayılan yalnız hiç kaydedilmemişte uygulanır.
    clipboard_mode: Literal["manual", "auto", "links"] = "links"
    # Yeni sürüm denetimi (app/updates/): açıkken OpenDeX GitHub'dan yalnız sürüm numarasını sorar (açılıştan ~30 sn sonra, sonra
    # günde bir). Kapalıyken yalnız kullanıcının "Şimdi denetle" dediği an sorar. Kanal: "stable" yalnız kararlı sürümler,
    # "beta" ön-sürümleri de gösterir.
    update_check_enabled: bool = True
    # Telefon Yükü paneli (app/telemetry/): açıkken OpenDeX telefondan birkaç saniyede bir yük ölçer (CPU, sıcaklık, güç). Kapalıyken
    # telefona bu panel için HİÇ sorulmaz; panel yalnız PC'de zaten bilinenleri (olaylar, gönderilen komutlar) ve istenince pil/işlemci
    # sıcaklığını gösterir.
    device_load_monitor: bool = True
    update_channel: Literal["stable", "beta"] = "stable"
    # Uygulamayı telefona aktarırken görevin pencereleme kipi. "fullscreen" (varsayılan, önerilen):
    # telefonun ekranını tamamen kaplar. "freeform" (deneysel): ekranın ~%80'inde ortalı serbest pencere; üretici
    # freeform ölçeği telefonda da uygulanabildiğinden görev küçük görünebilir.
    phone_handoff_windowing: Literal["fullscreen", "freeform"] = "fullscreen"
    # Bir pencerenin uygulaması TELEFONDA kapatılınca (Son Kullanılanlar'dan kaydırma, zorla durdurma):
    # "close" pencereyi kapatır, "badge" pencereyi bırakır ve üstünde "Yeniden aç / Kapat" gösterir.
    app_closed_behavior: Literal["close", "badge"] = "close"
    # Pencerenin X düğmesi (sanal ekran penceresi ve Çalışma Alanı penceresi aynı): "keep" uygulama telefonun arka
    # planında açık kalır (yarım mesaj, duraklatılmış video, kaydırma yeri korunur), "close" görevi kapatılır. Yalnız
    # kullanıcının X'i için: "Bağlantıyı kes" ve çıkış uygulamaları kapatmaz.
    window_close_action: Literal["keep", "close"] = "keep"
    # Telefon uygulaması kuruluyken, PC'de yazılan Türkçe harfler telefondaki kutuya doğrudan yazılsın mı (o sırada telefonun
    # klavyesi OpenDeX'inkidir). Kapalıyken bugünkü yol: harf panodan yapıştırılır.
    phone_direct_typing: bool = False
    # Telefon uygulamasının touchpad'i kilit ekranının üstünde de açılsın mı.
    phone_over_lock: bool = False

    @field_validator("audio_codec", mode="before")
    @classmethod
    def _opus_never_existed(cls, value: object) -> object:
        return "raw" if value == "opus" else value

    @field_validator("audio_output_mode", mode="before")
    @classmethod
    def _legacy_audio_output_mode(cls, value: object) -> object:
        """Kayıtlı eski adlar (ses çıkışı "Laptop"/"Çift") yeni sözlüğe çevrilir; bilinmeyen değer doğrulamada reddedilir."""
        return {"laptop": "pc", "dual": "both"}.get(value, value) if isinstance(value, str) else value

    @field_validator("handoff_prelanding", mode="before")
    @classmethod
    def _legacy_handoff_prelanding(cls, value: object) -> object:
        """Kayıtlı eski açık/kapalı anahtar: açık = "auto" (o zamanki davranış), kapalı = "off"."""
        return ("auto" if value else "off") if isinstance(value, bool) else value
