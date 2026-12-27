// OpenDeX Ayarları'nın saf modeli (React bilmez, birim testlidir): bölümler, ayar kayıt defteri (arama dizini),
// seçenek listeleri, hazır profiller, öneriler ve yerleşim kararı.
//
// Tasarım ilkesi — "kullanıcının niyeti": ayarlar teknik adlarına göre değil ne için kullanıldığına göre gruplanır
// (Görüntü, Yayın, Ses, Pencereler & Geçiş, Görünüm, Güç & Cihaz…). Her ayar TEK yerde tanımlanır (`SETTING_ITEMS`):
// başlık/açıklama arayüzde de aramada da aynı kaynaktan gelir, bu yüzden arama asla gerçek ekrandan sapmaz.

import { FIT_MODES } from '../window/fitModes.js';
import { t, activeLocale } from '../i18n/index.js';
import { CODEC_NAMES } from './codecSupport.js';

// ───────────────────────────────────────────────────────────────────────────────────────── Bölümler

/** Sol menü sırası. `label` boş = grup başlığı gösterilmez. */
export const SECTION_GROUPS = [
  { id: 'start', label: '', sections: ['overview'] },
  { id: 'experience', label: t('settings.deneyim'), sections: ['display', 'stream', 'audio', 'windows', 'notifications', 'appearance'] },
  { id: 'device', label: t('settings.cihaz_sistem'), sections: ['phone', 'power', 'advanced', 'about'] },
];

export const SECTIONS = {
  overview: { id: 'overview', label: t('settings.genel_bakis'), subtitle: t('settings.durum_hazir_profiller_ve_oneriler') },
  display: { id: 'display', label: t('common.goruntu'), subtitle: t('settings.netlik_yogunluk_ve_ekran_sigdirma') },
  stream: { id: 'stream', label: t('settings.yayin'), subtitle: t('settings.kodlayici_kare_hizi_ve_bant_genisligi') },
  audio: { id: 'audio', label: t('common.ses'), subtitle: t('settings.yonlendirme_ve_ses_kodlayici') },
  windows: { id: 'windows', label: t('settings.pencereler_gecis'), subtitle: t('settings.pencere_davranisi_ve_telefon_pc_gecisi') },
  notifications: { id: 'notifications', label: t('settings.notifications'), subtitle: t('settings.notifications_sub') },
  appearance: { id: 'appearance', label: t('common.gorunum'), subtitle: t('settings.tema_ve_arka_plan') },
  phone: { id: 'phone', label: t('footprint.baslik'), subtitle: t('footprint.bolum_alt_baslik') },
  power: { id: 'power', label: t('settings.guc_cihaz'), subtitle: t('settings.pil_tasarrufu_ve_cihaz_hafizasi') },
  advanced: { id: 'advanced', label: t('settings.gelismis_teshis'), subtitle: t('settings.gunlukler_kapasite_testi_ve_sistem') },
  about: { id: 'about', label: t('settings.hakkinda'), subtitle: t('settings.mimari_ilkeler_ve_platform_sinirlari') },
};

export const SECTION_ORDER = SECTION_GROUPS.flatMap((group) => group.sections);
export const DEFAULT_SECTION = 'overview';
export const isSection = (id) => Object.prototype.hasOwnProperty.call(SECTIONS, id);

// ───────────────────────────────────────────────────────────────────────────────────────── Ayar kayıt defteri

/**
 * id → { section, title, description, keywords }. Arama başlık > anahtar sözcük > açıklama sırasıyla puanlar.
 * `description` tek cümlelik özet; uzun teknik ayrıntı ilgili bölümde "Ayrıntılar" altında durur.
 */
export const SETTING_ITEMS = {
  profiles: {
    section: 'overview',
    title: t('settings.hazir_profiller'),
    description: t('settings.tek_dokunusla_yayin_kalitesini'),
    keywords: ['profil', 'profile', 'kalite', 'pil', 'denge'],
  },
  realResolution: {
    section: 'display',
    title: t('settings.yeniden_boyutlandirmada_gercek'),
    description: t('settings.daha_keskin_goruntu_boyut_degisiminde'),
    keywords: ['keskin', 'netlik', 'dinamik', t('settings.boyutlandir'), 'resize', 'donma'],
  },
  instantResize: {
    section: 'display',
    title: t('settings.aninda_boyutlandir'),
    description: t('settings.pencere_birakildigi_an_yeni_boyuta'),
    keywords: ['resize', t('settings.hizli'), 'gecikme'],
  },
  resolutionMode: {
    section: 'display',
    title: t('settings.cozunurluk_ve_gorunum_stratejisi'),
    description: t('settings.pencerenize_uygulanacak_cozunurluk'),
    keywords: [t('settings.cozunurluk'), '1080p', '2k', 'tablet', 'dinamik', 'fix', 'zoom', 'oran'],
  },
  customDpi: {
    section: 'display',
    title: t('settings.ozel_dpi_icerik_yogunlugu'),
    description: t('settings.ekrandaki_metin_ikon_ve_icerik'),
    keywords: ['özel dpi', 'içerik yoğunluğu', t('settings.yogunluk'), 'metin boyutu', t('settings.olcek'), t('settings.buyuk_yazi'), t('settings.erisilebilirlik')],
  },
  targetDp: {
    section: 'display',
    title: t('settings.mantiksal_dp_alan_pazarligi_target_dp'),
    description: t('settings.android_e_iletilen_mantiksal_calisma'),
    keywords: ['target dp', 'mantıksal dp', 'sw600', t('settings.tablet_duzeni'), t('settings.calisma_alani'), 'smallest width'],
  },
  fitMode: {
    section: 'display',
    title: t('common.goruntu_sigdirma'),
    description: t('settings.goruntu_pencereye_nasil_oturur'),
    keywords: ['fit', 'kaplama', t('settings.siyah_cubuk'), 'letterbox', t('settings.kirp'), 'uzat', 'canvas'],
  },
  sharpen: {
    section: 'display',
    title: t('settings.doku_kenar_keskinlestirme'),
    description: t('settings.metin_ve_simge_kenarlarindaki'),
    keywords: ['sharpening', 'shader', 'lanczos', 'cas', 'netlik', t('settings.bulanik')],
  },
  pixelPerfect: {
    section: 'display',
    title: t('settings.fiziksel_1_1_subpixel_esleme_pixel'),
    description: t('settings.windows_125_olcekleme_bulanikligini'),
    keywords: ['dpr', 'subpixel', t('settings.bulanik'), t('settings.windows_olcekleme'), 'pixel perfect'],
  },
  codec: {
    section: 'stream',
    title: t('settings.video_kodlama_sikistirma_motoru'),
    description: t('settings.goruntu_netligini_belirleyen_donanim'),
    keywords: ['h265', 'hevc', 'h264', 'av1', 'kodek', 'encoder', t('settings.sikistirma')],
  },
  fps: {
    section: 'stream',
    title: t('common.maksimum_fps'),
    description: t('settings.ekran_tazeleme_ve_kare_hizi_yuksek'),
    keywords: [t('settings.kare_hizi'), t('settings.akicilik'), 'fps', '60', '30', 'pil'],
  },
  bitrate: {
    section: 'stream',
    title: t('common.video_bit_hizi'),
    description: t('settings.goruntu_netligini_ve_bant_genisligini'),
    keywords: ['mbps', t('settings.bant_genisligi'), 'kalite', 'bitrate', t('settings.ag')],
  },
  windowLimit: {
    section: 'stream',
    title: t('settings.maksimum_canli_pencere_enkoder_siniri'),
    description: t('settings.ayni_anda_canli_video_yayini_yapacak'),
    keywords: ['encoder', 'enkoder', t('settings.pencere_sayisi'), 'limit', 'kapasite'],
  },
  audioRoute: {
    section: 'audio',
    title: t('common.ses_cikisi'),
    description: t('settings.android_seslerinin_nereye_gidecegi'),
    keywords: [t('settings.hoparlor'), 'telefon', 'dex', 'ikisi', t('settings.yonlendirme'), t('settings.kulaklik'), 'ses'],
  },
  audioMultiFocus: {
    section: 'audio',
    title: t('audio_focus.baslik'),
    description: t('audio_focus.aciklama'),
    keywords: ['multi', 'focus', 'odak', t('settings.yonlendirme'), 'aynı anda', 'durduruyor', 'çoklu', 'birlikte', 'ses'],
  },
  audioSync: {
    section: 'audio',
    title: t('common.telefon_dex_ince_ayari'),
    description: t('settings.ikisi_rotasinda_telefon_ve_dex_sesini'),
    keywords: ['senkron', 'gecikme', 'hizalama', 'ince ayar', 'eko', 'sync'],
  },
  windowingMode: {
    section: 'windows',
    title: t('common.varsayilan_pencereleme_davranisi'),
    description: t('settings.yeni_bir_pencerenin_nerede_dogacagi'),
    keywords: ['eko', t('settings.calisma_alani'), 'workspace', t('settings.bagimsiz'), 'hibrit', 'vd', 'sanal ekran'],
  },
  handoffWindowing: {
    section: 'windows',
    title: t('common.telefona_aktarma_kipi'),
    description: t('settings.telefona_aktarilan_uygulama_tam_ekran'),
    keywords: ['freeform', 'serbest pencere', 'tam ekran', 'aktar', 'handoff', 'hyperos'],
  },
  appClosed: {
    section: 'windows',
    title: t('common.uygulama_telefonda_kapatilinca'),
    description: t('settings.telefondan_kapatilan_uygulamanin_2'),
    keywords: [t('settings.son_kullanilanlar'), 'kapat', t('settings.yeniden_ac'), 'rozet'],
  },
  closeAction: {
    section: 'windows',
    title: t('closing.setting'),
    description: t('closing.setting_desc'),
    keywords: ['x', 'çarpı', 'kapat', 'çık', 'tepsi', 'close', 'quit', 'tray'],
  },
  autostart: {
    section: 'windows',
    title: t('start.autostart'),
    description: t('start.autostart_hint'),
    keywords: ['başlangıç', 'açılış', 'otomatik', 'windows', 'startup', 'autostart', 'boot'],
  },
  startWatch: {
    section: 'windows',
    title: t('start.watch'),
    description: t('start.watch_hint'),
    keywords: ['otomatik', 'bağlan', 'usb', 'kablo', 'wifi', '5555', 'auto connect'],
  },
  startOpen: {
    section: 'windows',
    title: t('start.open'),
    description: t('start.open_hint'),
    keywords: ['masaüstü', 'otomatik', 'desktop', 'startup'],
  },
  windowClose: {
    section: 'windows',
    title: t('common.x_dugmesine_basilinca'),
    description: t('settings.x_kapsam_notu'),
    keywords: ['x', 'kapat', 'close', 'workspace', 'vd', t('common.telefonda_acik_kalsin'), t('common.uygulama_kapansin')],
  },
  mouseLook: {
    section: 'windows',
    title: t('settings.fare_ile_nisan_al_oyun_duzeni'),
    description: t('settings.fare_imleci_yakalanir_hareketi_kamerayi'),
    keywords: ['fare', 'mouse', 'nisan', 'bakis', 'kamera', 'oyun', 'ctrl', 'pubg', 'fps', 'aim', 'look'],
  },
  mouseSensitivity: {
    section: 'windows',
    title: t('settings.fare_duyarliligi'),
    description: t('settings.fareyle_bakis_hizi_1_imlecle'),
    keywords: ['fare', 'mouse', 'hassasiyet', 'duyarlilik', 'sensitivity', 'nisan', 'bakis'],
  },
  captureFolders: {
    section: 'windows',
    title: t('capture.klasorler'),
    description: `${t('capture.klasor_ekran')} · ${t('capture.klasor_video')}`,
    keywords: ['ekran görüntüsü', 'ekran goruntusu', 'screenshot', 'video', 'kayıt', 'kayit', 'recording', 'klasör', 'klasörü', 'klasor', 'klasoru', 'folder', 'konum', 'nereye', 'kaydet', 'resimler', 'videolar', 'pictures'],
  },
  headerHover: {
    section: 'windows',
    title: t('common.surukleyici_baslik_varsayilan'),
    description: t('settings.genele_uy_pencerelerde_baslik_cubugu'),
    keywords: [t('settings.baslik_cubugu'), 'hover', t('settings.gizli_baslik'), 'titlebar'],
  },
  dpLock: {
    section: 'windows',
    title: t('common.varsayilan_flex_dp_kilidi'),
    description: t('settings.boyutlandirmada_dpi_i_sabit_tutar'),
    keywords: ['kilit', 'flex', 'dp', t('settings.sabit_yogunluk'), 'resize'],
  },
  stealth: {
    section: 'windows',
    title: t('settings.stealth_dp_telefonda_acik_uygulamayi'),
    description: t('settings.telefonda_calisan_uygulama_dex_te'),
    keywords: ['stealth', 'sanal ekran', t('settings.dpi_gecisi'), 'kaplama'],
  },
  handoffPrelanding: {
    section: 'windows',
    title: t('settings.telefona_aktarirken_on_inis'),
    description: t('settings.boyut_ve_dpi_degisimi_telefonda_degil'),
    keywords: [t('settings.on_inis'), 'prelanding', 'aktar', t('settings.gecis'), t('settings.yanlis_yerlesim'), 'otomatik', 'pencere'],
  },
  densityRefresh: {
    section: 'windows',
    title: t('settings.dpi_sonrasi_uygulamayi_yenile'),
    description: t('settings.dpi_degisen_uygulamanin_arayuzunu'),
    keywords: ['yenile', 'youtube', t('settings.yogunluk'), 'density', 'yeniden kur'],
  },
  densityRefreshHard: {
    section: 'windows',
    title: t('settings.sert_yenileme_sureci_yeniden_baslat'),
    description: t('settings.yalnizca_nazik_yenileme_yetmiyorsa_2'),
    keywords: [t('settings.surec'), 'restart', 'zorla', 'arka plan servisi'],
  },
  language: {
    section: 'appearance',
    title: t('settings.language'),
    description: t('settings.language_desc'),
    keywords: ['dil', 'language', 'türkçe', 'english', 'sprache', 'langue', 'idioma'],
  },
  interfaceSize: {
    section: 'appearance',
    title: t('settings.interface_size'),
    description: t('settings.interface_size_desc'),
    keywords: ['yazı', 'büyük', 'küçük', 'ölçek', 'zoom', 'scale', 'font', t('settings.erisilebilirlik')],
  },
  palette: {
    section: 'appearance',
    title: t('settings.renk_paleti'),
    description: t('settings.renk_paleti_aciklama'),
    keywords: ['renk', 'palet', 'mono', 'siyah', 'beyaz', 'bej', 'color', 'palette'],
  },
  theme: {
    section: 'appearance',
    title: t('settings.masaustu_gorunum_temasi'),
    description: t('settings.arayuzun_genel_temasini_secin_acik_ya'),
    keywords: ['tema', t('settings.karanlik'), 'koyu', t('common.acik'), 'dark', 'light', 'gece'],
  },
  phoneApp: {
    section: 'phone',
    title: t('companion.name'),
    description: t('companion.card_body'),
    keywords: ['uygulama', 'kumanda', 'kur', 'güncelle', 'kaldır', 'app', 'remote', 'install', 'uninstall', 'pad', 'touchpad'],
  },
  phoneControl: {
    section: 'phone',
    title: t('companion.allow'),
    description: t('companion.allow_hint'),
    keywords: ['kumanda', 'izin', 'fare', 'klavye', 'eşleşme', 'remote', 'control', 'permission', 'mouse', 'keyboard'],
  },
  phoneReplies: {
    section: 'phone',
    title: t('companion.replies'),
    description: t('companion.replies_hint'),
    keywords: ['bildirim', 'cevap', 'yanıt', 'mesaj', 'notification', 'reply', 'answer', 'message'],
  },
  phoneOverLock: {
    section: 'phone',
    title: t('companion.over_lock'),
    description: t('companion.over_lock_hint'),
    keywords: ['kilit', 'kilitli', 'kilit ekranı', 'touchpad', 'pad', 'lock screen', 'locked'],
  },
  phoneTyping: {
    section: 'phone',
    title: t('companion.typing'),
    description: t('companion.typing_hint'),
    keywords: ['türkçe', 'harf', 'klavye', 'yazma', 'pano', 'ğ', 'ş', 'ı', 'keyboard', 'letters', 'typing', 'clipboard'],
  },
  phonePick: {
    section: 'phone',
    title: t('companion.pick_button'),
    description: t('companion.pick_button_hint'),
    keywords: ['telefondan', 'dosya seç', 'fotoğraf', 'kamera', 'galeri', 'ekle', 'open', 'file', 'photo', 'camera', 'attach'],
  },
  phoneAutostart: {
    section: 'phone',
    title: t('companion.autostart'),
    description: t('companion.autostart_hint'),
    keywords: ['kumanda', 'windows', 'başlangıç', 'açılış', 'startup', 'autostart', 'remote'],
  },
  phoneQr: {
    section: 'phone',
    title: t('companion.qr_title'),
    description: t('companion.qr_scan'),
    keywords: ['qr', 'karekod', 'eşle', 'kablosuz', 'telefon ekle', 'pair', 'wireless'],
  },
  phoneFootprint: {
    section: 'phone',
    title: t('footprint.baslik'),
    description: t('footprint.bolum_alt_baslik'),
    keywords: [
      t('footprint.caption_baslik'), t('footprint.three_fingers_baslik'), t('footprint.stay_awake_baslik'), t('footprint.transition_animation_baslik'),
      t('footprint.resizable_apps_baslik'), 'geri al', 'varsayılan', 'sıfırla', 'caption', 'başlık çubuğu', 'uyanık',
      'geliştirici seçenekleri', 'developer', 'animasyon', 'global',
    ],
  },
  gpuPreference: {
    section: 'power',
    title: t('settings.ekran_karti_gpu'),
    description: t('settings.masaustu_arayuzunu_hangi_ekran_karti_cizsin'),
    keywords: ['gpu', 'rtx', 'nvidia', 'amd', 'radeon', 'intel', 'ekran karti', 'graphics card', 'donanim hizlandirma', 'surucu', 'imlec', 'donma', 'tam ekran', 'bellek', 'sorun giderme'],
  },
  dimPhone: {
    section: 'power',
    title: t('settings.kullanirken_telefon_ekranini_karart'),
    description: t('settings.goruntu_kalitesini_ve_yayini'),
    keywords: ['pil', 'ekran kapat', 'karart', 'uyku', 'tasarruf', t('settings.isi')],
  },
  rememberDevices: {
    section: 'power',
    title: t('settings.bu_bilgisayarda_cihazlari_hatirla'),
    description: t('settings.baglanan_cihazlar_kayitli_cihazlar'),
    keywords: [t('settings.kayitli_cihaz'), t('settings.paylasilan_bilgisayar'), 'gizlilik', t('settings.tek_tik'), t('settings.baglan')],
  },
  tcpipOnExit: {
    section: 'power',
    title: t('wifisafety.onexit_title'),
    description: t('wifisafety.onexit_desc'),
    keywords: ['5555', 'tcpip', 'adb', 'wifi', 'kablosuz', 'wireless', 'güvenlik', 'security', 'şifresiz', 'port', 'kapat', 'close'],
  },
  clipboardMode: {
    section: 'power',
    title: t('clipboard.title'),
    description: t('clipboard.setting_desc'),
    keywords: ['pano', 'clipboard', 'kopyala', 'yapistir', 'copy', 'paste', 'telefon'],
  },
  pauseWhenLocked: {
    section: 'power',
    title: t('presence.lock_title'),
    description: t('presence.lock_desc'),
    keywords: ['kilit', 'uyku', 'lock', 'sleep', 'win+l', 'gizlilik', 'privacy', 'ses', 'duraklat'],
  },
  windowsSearch: {
    section: 'power',
    title: t('links.search_title'),
    description: t('links.search_desc'),
    keywords: ['arama', 'ara', 'search', 'windows', 'başlat', 'start', 'menü', 'kısayol', 'uygulama'],
  },
  windowsNotifications: {
    section: 'notifications',
    title: t('wintoast.title'),
    description: t('wintoast.desc'),
    keywords: ['bildirim', 'notification', 'windows', 'arama', 'call', 'kod', 'otp', 'code', 'whatsapp', 'sms'],
  },
  windowsNotificationsLevel: {
    section: 'notifications',
    title: t('notify_apps.level_title'),
    description: t('notify_apps.level_desc'),
    keywords: ['bildirim', 'notification', 'önemli', 'important', 'çok', 'azalt', 'sessiz', 'reklam', 'spam', 'mesaj', 'kod'],
  },
  windowsNotificationsApps: {
    section: 'notifications',
    title: t('notify_apps.title'),
    description: t('notify_apps.desc'),
    keywords: ['bildirim', 'notification', 'uygulama', 'app', 'sustur', 'mute', 'kapat', 'whatsapp', 'instagram', 'hangi'],
  },
  windowsNotificationsHide: {
    section: 'notifications',
    title: t('wintoast.hide_title'),
    description: t('wintoast.hide_desc'),
    keywords: ['bildirim', 'notification', 'gizlilik', 'privacy', 'gizle', 'hide', 'mesaj'],
  },
  showHotkey: {
    section: 'power',
    title: t('keys.show'),
    description: t('keys.show_desc'),
    keywords: ['kısayol', 'shortcut', 'hotkey', 'tuş', 'klavye', 'öne getir', 'gizle', 'f1'],
  },
  panicHotkey: {
    section: 'power',
    title: t('presence.hotkey_title'),
    description: t('presence.hotkey_desc'),
    keywords: ['panik', 'panic', 'gizle', 'hide', 'gizlilik', 'privacy', 'kisayol', 'hotkey'],
  },
  autoConnect: {
    section: 'power',
    title: t('settings.auto_connect'),
    description: t('settings.auto_connect_desc'),
    keywords: ['kablosuz', 'wifi', 'wireless', 'otomatik', 'auto', 'baglan', 'connect', 'telefon'],
  },
  usbStability: {
    section: 'power',
    title: t('settings.ekran_kilidi_baglantiyi_kesmesin'),
    description: t('settings.kablo_takili_degilken_bile_kilidi'),
    keywords: ['usb', 'kilit', 'adbd', 'daemon', 'kopma', 'baglanti', 'connection'],
  },
  logs: {
    section: 'advanced',
    title: t('settings.tanilama_gunlugu'),
    description: t('settings.sorunu_yeniden_urettikten_hemen_sonra'),
    keywords: ['log', t('settings.gunluk'), 'hata', 'destek', 'pano', 'kopyala', 'rapor'],
  },
  trace: {
    section: 'advanced',
    title: t('settings.ayrintili_izleme'),
    description: t('settings.secilen_akislarin_ayrintili'),
    keywords: ['trace', 'izleme', 'konsol', 'debug', 'handoff', 'video'],
  },
  encoderTest: {
    section: 'advanced',
    title: t('settings.encoder_kapasite_testi'),
    description: t('settings.cihazin_ayni_anda_kac_pencere'),
    keywords: ['kapasite', 'stres', 'test', t('settings.pencere_sayisi'), 'encoder'],
  },
  systemInfo: {
    section: 'advanced',
    title: t('settings.sistem_bilgisi'),
    description: t('settings.surum_cekirdek_bilesenler_ve'),
    keywords: [t('settings.surum'), 'scrcpy', 'versiyon', 'engine', 'protokol'],
  },
  updates: {
    section: 'about',
    title: t('updates.about_title'),
    description: t('updates.about_desc'),
    keywords: [t('settings.surum'), 'güncelleme', 'update', 'github', 'yeni sürüm', 'version', 'sürüm'],
  },
  architecture: {
    section: 'about',
    title: t('settings.acik_kaynak_sistem_mimarisi'),
    description: t('settings.sifir_kurulum_zero_apk_telefona'),
    keywords: ['zero apk', 'root', 'knox', 'garanti', 'adb', 'gizlilik', t('settings.acik_kaynak')],
  },
  directReply: {
    section: 'about',
    title: t('settings.bildirimlerden_dogrudan_yanit_neden'),
    description: t('settings.android_guvenlik_bariyeri'),
    keywords: ['bildirim', t('settings.yanit'), 'whatsapp', 'remoteinput', 'reply', 'telegram'],
  },
};

export const settingItem = (id) => SETTING_ITEMS[id];

// ───────────────────────────────────────────────────────────────────────────────────────── Arama

const FOLD = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };

/** Küçük harf + Türkçe aksan katlama: "cozunurluk" ⇢ "çözünürlük", "ISIK" ⇢ "ışık" ile de eşleşir. */
export function fold(text) {
  return String(text ?? '')
    .toLocaleLowerCase(activeLocale())
    .replace(/[çğıöşüâîû]/g, (ch) => FOLD[ch] || ch)
    .replace(/i̇/g, 'i')
    .trim();
}

const WORD_SPLIT = /[\s/&().:'’‑×-]+/;
const startsWord = (text, token) => text.split(WORD_SPLIT).some((word) => word.startsWith(token));

/** Ayarın kendi metinlerinde bir sözcüğün puanı: başlık > anahtar sözcük > bölüm adı > açıklama; yoksa 0. */
function itemTokenScore(fields, token) {
  if (fields.title.startsWith(token)) return 12;
  if (startsWord(fields.title, token)) return 9;
  if (fields.title.includes(token)) return 6;
  if (fields.keywords.includes(token)) return 5;
  if (fields.section.includes(token)) return 3;
  if (fields.description.includes(token)) return 2;
  return 0;
}

/** Kartın içindeki bir seçenekte sözcüğün puanı: etiket ("16 Mbps") > etiket hapı ("2K") > seçeneğin açıklaması. */
function optionTokenScore(fields, token) {
  if (startsWord(fields.label, token)) return 8;
  if (fields.label.includes(token)) return 7;
  if (fields.tag.includes(token)) return 5;
  if (fields.description.includes(token)) return 2;
  return 0;
}

/** Seçeneğin kendisini öne çıkaran en düşük puan: yalnız açıklamasında geçen sözcük o kartı vurgulatmaz (gürültü). */
const OPTION_HIT_MIN = 5;

/**
 * Ayarlarda arama. Her sözcük ayarın başlık/anahtar/açıklama/bölüm adında YA DA kartın içindeki bir seçenekte geçmelidir
 * (VE); başlık eşleşmesi en yüksek puan. Bir seçenek sözcüğü ayarın kendisinden daha iyi karşılıyorsa sonuç o seçenekleri
 * `options` olarak taşır ("1 mbps" → Video bit hızı · 12 Mbps, 16 Mbps): sonuç listesinde gösterilir, gidince o kartlar vurgulanır.
 * Boş sorgu boş liste döner. En çok `limit` sonuç.
 */
export function searchSettings(query, { limit = 12, items = SETTING_ITEMS, options = SETTING_OPTIONS } = {}) {
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const results = [];
  for (const [id, item] of Object.entries(items)) {
    const fields = {
      title: fold(item.title),
      keywords: fold((item.keywords || []).join(' ')),
      description: fold(item.description),
      section: fold(SECTIONS[item.section]?.label || ''),
    };
    const own = tokens.map((token) => itemTokenScore(fields, token));
    let score = own.every(Boolean) ? own.reduce((sum, value) => sum + value, 0) : 0;

    const hits = [];
    for (const option of options[id] || []) {
      const optionFields = { label: fold(option.label), tag: fold(option.tag), description: fold(option.description) };
      let optionScore = 0;
      let lifted = false;
      for (let i = 0; i < tokens.length; i += 1) {
        const value = optionTokenScore(optionFields, tokens[i]);
        if (value > own[i] && value >= OPTION_HIT_MIN) lifted = true;
        const best = Math.max(own[i], value);
        if (!best) {
          optionScore = 0;
          break;
        }
        optionScore += best;
      }
      if (optionScore && lifted) hits.push({ option, score: optionScore });
    }
    const topOption = hits.length ? Math.max(...hits.map((hit) => hit.score)) : 0;
    score = Math.max(score, topOption);
    if (!score) continue;
    const matched = hits
      .filter((hit) => hit.score === topOption)
      .map(({ option }) => ({ value: option.value, label: option.label }));
    results.push({
      id,
      section: item.section,
      title: item.title,
      description: item.description,
      score,
      ...(matched.length ? { options: matched } : {}),
    });
  }
  results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, activeLocale()));
  return results.slice(0, limit);
}

/** The first page of Settings (sections/basic.jsx): at most twelve. The rest is behind "Advanced". */
export const BASIC_ITEMS = [
  'profiles', 'customDpi', 'audioRoute', 'clipboardMode', 'autoConnect', 'dimPhone',
  'windowsNotifications', 'closeAction', 'theme', 'language', 'showHotkey', 'captureFolders',
];

// ───────────────────────────────────────────────────────────────────────────────────────── Seçenekler

export const RESOLUTION_OPTIONS = [
  { value: 'dynamic', label: t('common.dinamik'), description: t('settings.pencerenin_o_anki_boyutuna_otomatik'), tag: t('settings.otomatik_esnek') },
  { value: 'phone_scale', label: t('settings.telefon_olcegi_zoom'), description: t('settings.uygulamalar_telefondaki_duzenle'), tag: t('settings.telefon_duzeni') },
  { value: 'dynamic_fix', label: t('settings.dinamik_fix_tam_oturtma'), description: t('settings.video_alaninin_oranini_birebir_izler'), tag: t('settings.tam_oran') },
  { value: '1080p', label: t('settings.sabit_1080p_standart'), description: t('settings.16_9_genis_ekran_standart_masaustu'), tag: '1920×1080' },
  { value: 'tablet', label: t('settings.tablet_modu'), description: t('settings.dikey_alani_yuksek_tek_ekranda_daha'), tag: '1920×1200' },
  { value: '2k', label: t('settings.sabit_2k_masaustu'), description: t('settings.genis_ve_2k_monitorler_icin_yuksek'), tag: '2560×1440' },
  { value: '2.5k', label: t('settings.2_5k_tablet'), description: t('settings.en_yuksek_dikey_alan_dokuman_okuma_ve'), tag: '2560×1600' },
];

export const DPI_OPTIONS = [
  { value: 'auto', label: t('common.otomatik'), description: t('settings.pencere_boyutuna_gore_ergonomik'), tag: t('common.onerilen') },
  { value: '180', label: '180 DPI', description: t('settings.genis_calisma_alani_cok_sutunlu'), tag: t('common.masaustu') },
  { value: '200', label: '200 DPI', description: t('settings.gozu_yormayan_altin_oran_cogu_1080p'), tag: t('settings.optimum') },
  { value: '220', label: '220 DPI', description: t('settings.dengeli_yazi_boyutu_tablet_gorunumu'), tag: t('settings.kompakt') },
  { value: '240', label: '240 DPI', description: t('settings.genis_dokunmatik_hedefler_ve_buyuk'), tag: t('settings.buyuk_metin') },
  { value: '320', label: '320 DPI', description: t('settings.en_buyuk_simge_ve_metinler_ust_duzey'), tag: t('settings.erisilebilirlik_2') },
];

export const TARGET_DP_OPTIONS = [
  { value: 'auto', label: t('common.otomatik'), description: t('settings.pencere_boyutuna_gore_dinamik'), tag: t('common.onerilen') },
  { value: '600', label: '600 dp', description: t('settings.tablet_duzeni_iki_sutunlu_master'), tag: t('common.tablet') },
  { value: '720', label: '720 dp', description: t('settings.standart_masaustu_cok_sutunlu_dex'), tag: t('common.masaustu') },
  { value: '840', label: '840 dp', description: t('settings.genis_ekranlarda_uretkenlik_ve'), tag: t('settings.genis') },
  { value: '960', label: '960 dp', description: t('settings.16_10_dikey_alan_ve_maksimum_icerik'), tag: t('common.yogun') },
];

export const CODEC_OPTIONS = [
  { value: 'auto', label: t('common.otomatik'), description: t('settings.cihazin_donanimina_gore_en_iyi'), tag: t('common.onerilen') },
  { value: 'h265', label: 'H.265 (HEVC)', description: t('settings.daha_keskin_metin_daha_az_renk'), tag: t('settings.maksimum_netlik_2') },
  { value: 'av1', label: 'AV1', description: t('settings.yeni_nesil_ultra_verimli_yalnizca'), tag: t('settings.yeni_nesil') },
  { value: 'h264', label: 'H.264', description: t('settings.eski_donanimlar_icin_evrensel'), tag: t('settings.uyumlu') },
];

export const SHARPEN_OPTIONS = [
  { value: 'smart', label: t('settings.akilli'), description: t('settings.gozu_yormadan_dogal_ve_temiz_kenar'), tag: t('common.onerilen') },
  { value: 'ultra', label: t('settings.ultra_keskin'), description: t('settings.yuksek_kontrastli_kristal_harfler'), tag: t('settings.ultra') },
  { value: 'off', label: t('common.kapali_2'), description: t('settings.filtresiz_duz_cizim'), tag: t('settings.standart') },
];

export const FPS_OPTIONS = [
  { value: '15', label: '15 FPS', description: t('settings.dusuk_veri_kullanimi'), tag: t('settings.tasarruf') },
  { value: '30', label: '30 FPS', description: t('settings.standart_akicilik'), tag: t('common.dengeli_2') },
  { value: '60', label: '60 FPS', description: t('taskbar.akici'), tag: t('common.onerilen') },
  { value: '120', label: '120 FPS', description: t('settings.120_hz_ekran_ister'), tag: t('settings.ultra') },
];

export const BITRATE_OPTIONS = [
  { value: '2', label: t('settings.2_mbps'), description: t('settings.zayif_ag_icin'), tag: t('settings.dusuk') },
  { value: '4', label: t('common.4_mbps'), description: t('settings.orta_kalite'), tag: t('common.dengeli_2') },
  { value: '8', label: t('common.8_mbps'), description: t('settings.kristal_netlik'), tag: t('common.varsayilan') },
  { value: '12', label: t('common.12_mbps'), description: t('settings.ultra_hd'), tag: t('settings.yuksek') },
  { value: '16', label: t('common.16_mbps'), description: t('settings.2k_netlik_icin_onerilir'), tag: '2K' },
  { value: '20', label: t('common.20_mbps'), description: t('settings.en_yuksek_kalite'), tag: t('settings.maksimum') },
];

export const WINDOW_LIMIT_OPTIONS = [
  { value: 'auto', label: t('common.otomatik'), description: t('settings.cihazin_test_edilmis_donanim_sinirini'), tag: t('settings.donanim_siniri') },
  { value: '2', label: t('settings.2_pencere'), description: t('settings.yan_yana_iki_canli_pencere'), tag: t('settings.2_aktif') },
  { value: '3', label: t('settings.3_pencere'), description: t('settings.dengeli_kaynak_kullanimi'), tag: t('settings.3_aktif') },
  { value: '4', label: t('settings.4_pencere'), description: t('settings.coklu_gorev_icin_ideal'), tag: t('settings.4_aktif') },
  { value: '6', label: t('settings.6_pencere'), description: t('settings.yuksek_performansli_cihazlar'), tag: t('settings.6_aktif') },
  { value: '16', label: t('settings.16_pencere'), description: t('settings.maksimum_donanim_kapasitesi'), tag: t('settings.maks_16') },
];

export const FIT_OPTIONS = [
  { value: 'fill', label: FIT_MODES.fill.label, description: t('settings.pencereyi_kenardan_kenara_doldurur'), tag: t('common.onerilen') },
  { value: 'contain', label: FIT_MODES.fit.label, description: t('settings.orani_korur_uzatmaz_yanlarda_siyah'), tag: t('settings.sifir_esneme') },
  { value: 'cover', label: FIT_MODES.cover.label, description: t('settings.uzatmadan_yakinlasir_kenardaki'), tag: t('settings.zoom_kirpma') },
];

export const AUDIO_ROUTE_TEXT = {
  phone: { description: t('settings.sesler_telefonun_hoparlorunden_ya_da'), tag: t('settings.telefonda_cal') },
  pc: { description: t('settings.android_sesleri_bilgisayara_dex'), tag: t('common.onerilen') },
  both: { description: t('settings.sesler_ayni_anda_hem_telefondan_hem'), tag: t('settings.eszamanli') },
};

export const PALETTE_OPTIONS = [
  { value: 'mono', label: t('settings.palet_mono'), description: t('settings.palet_mono_aciklama'), tag: t('common.varsayilan') },
  { value: 'beige', label: t('settings.palet_bej'), description: t('settings.palet_bej_aciklama') },
];

export const THEME_OPTIONS = [
  { value: 'light', label: t('common.acik_2'), description: t('settings.temiz_gri_beyaz_yuzeyler_yuksek'), tag: t('common.varsayilan') },
  { value: 'dark', label: t('settings.karanlik_2'), description: t('settings.derin_gece_tonlari_ve_cam_efekti_gozu'), tag: t('settings.gece') },
];

export const WINDOWING_MODE_OPTIONS = [
  { value: 'eco', label: t('common.eko_calisma_alani'), description: t('settings.paylasimli_tek_encoder_en_dusuk_isi'), tag: '1 encoder' },
  { value: 'independent', label: t('common.bagimsiz_ekranlar'), description: t('settings.her_pencere_kendi_sanal_ekraninda_en'), tag: t('settings.pencere_basina_vd') },
  { value: 'hybrid', label: t('common.hibrit_otomatik'), description: t('settings.cihaz_kapasitesine_gore_otomatik_secer'), tag: t('common.onerilen') },
];

export const HANDOFF_OPTIONS = [
  { value: 'fullscreen', label: t('common.tam_ekran'), description: t('settings.uygulama_telefonun_ekranini_tamamen'), tag: t('common.onerilen') },
  { value: 'freeform', label: t('common.serbest_pencere'), description: t('settings.hyperos_un_kendi_kucuk_penceresi'), tag: t('common.kucuk_pencere') },
];

/** Telefona aktarırken ön-iniş (windowModel PRELANDING_MODES): genel ayar; bir pencere kendi seçimini DeX Ayarları / Hub'da yapar. */
export const PRELANDING_OPTIONS = [
  { value: 'auto', label: t('common.otomatik_2'), description: t('settings.on_inis_otomatik_aciklama'), tag: t('common.onerilen') },
  { value: 'on', label: t('common.acik_2'), description: t('settings.on_inis_acik_aciklama'), tag: t('settings.her_aktarimda') },
  { value: 'off', label: t('common.kapali_2'), description: t('settings.on_inis_kapali_aciklama'), tag: t('settings.tek_adim') },
];

export const APP_CLOSED_OPTIONS = [
  { value: 'close', label: t('common.pencereyi_kapat'), description: t('settings.telefondan_kapatilan_uygulamanin'), tag: t('common.varsayilan') },
  { value: 'badge', label: t('common.pencerede_goster'), description: t('settings.pencere_kalir_ustunde_yeniden_ac'), tag: t('common.yeniden_ac') },
];

export const WINDOW_CLOSE_OPTIONS = [
  { value: 'keep', label: t('common.telefonda_acik_kalsin'), description: t('settings.x_acik_kalsin_aciklama'), tag: t('common.varsayilan') },
  { value: 'close', label: t('common.uygulama_kapansin'), description: t('settings.x_kapansin_aciklama') },
];

/** Which of the phone's notifications come up on this computer (winToasts/toastRules.js). `short`: on the row of one app. */
export const NOTIFICATION_LEVEL_OPTIONS = [
  { value: 'all', label: t('notify_apps.all'), short: t('notify_apps.all'), description: t('notify_apps.all_hint') },
  { value: 'important', label: t('notify_apps.important'), short: t('notify_apps.important_short'), description: t('notify_apps.important_hint'), tag: t('common.onerilen') },
  { value: 'off', label: t('notify_apps.off'), short: t('notify_apps.off_short'), description: t('notify_apps.off_hint') },
];

/** The clipboard between the PC and the phone (backend `clipboard_mode`). */
export const CLIPBOARD_OPTIONS = [
  { value: 'manual', label: t('clipboard.off'), description: t('clipboard.manual_hint') },
  { value: 'auto', label: t('clipboard.auto'), description: t('clipboard.auto_hint') },
  { value: 'links', label: t('clipboard.links'), description: t('clipboard.links_hint'), tag: t('common.varsayilan') },
];

/** The key that hides OpenDeX from anywhere (src-tauri/presence.rs). */
export const PANIC_HOTKEY_OPTIONS = [
  { value: 'ctrl_alt_shift_h', label: 'Ctrl + Alt + Shift + H', description: t('presence.hotkey_default_hint'), tag: t('common.varsayilan') },
  { value: 'ctrl_shift_f12', label: 'Ctrl + Shift + F12', description: t('presence.hotkey_f12_hint') },
  { value: 'off', label: t('presence.hotkey_off'), description: t('presence.hotkey_off_hint') },
];

/** The key that brings OpenDeX in front from anywhere, and puts it away again (src-tauri/presence.rs). */
export const SHOW_HOTKEY_OPTIONS = [
  { value: 'ctrl_alt_shift_o', label: 'Ctrl + Alt + Shift + O', description: t('presence.hotkey_default_hint'), tag: t('common.varsayilan') },
  { value: 'ctrl_shift_f11', label: 'Ctrl + Shift + F11', description: t('presence.hotkey_f12_hint') },
  { value: 'off', label: t('presence.hotkey_off'), description: t('presence.hotkey_off_hint') },
];

/** The X of the DeX desktop (shell/closeAction.js; kept on this computer, not in the backend's settings). */
export const CLOSE_ACTION_OPTIONS = [
  { value: 'ask', label: t('closing.ask'), description: t('closing.ask_hint'), tag: t('common.varsayilan') },
  { value: 'tray', label: t('closing.tray'), description: t('closing.tray_hint') },
  { value: 'quit', label: t('closing.close'), description: t('closing.close_hint') },
];

/** The password-less 5555 port when leaving (backend `adb_tcpip_on_exit`). */
export const TCPIP_EXIT_OPTIONS = [
  { value: 'ask', label: t('wifisafety.onexit_ask'), description: t('wifisafety.onexit_ask_hint'), tag: t('common.varsayilan') },
  { value: 'close', label: t('wifisafety.onexit_close'), description: t('wifisafety.onexit_close_hint') },
  { value: 'keep', label: t('wifisafety.onexit_keep'), description: t('wifisafety.onexit_keep_hint') },
];

/** Masaüstü arayüzünü çizen ekran kartı (gpu.rs): değerler `lib/gpuPreference.js` GPU_MODES ile aynı. */
export const GPU_OPTIONS = [
  { value: 'auto', label: t('settings.windows_a_birak'), description: t('settings.genellikle_islemcideki_tumlesik_gpu_az_pil'), tag: t('common.varsayilan') },
  { value: 'high_performance', label: t('settings.ayrik_gpu_rtx_radeon'), description: t('settings.ayrik_ekran_kartini_kullanir_pil_harcar'), tag: t('settings.ayrik_gpu') },
  { value: 'software', label: t('settings.yazilim_gpu_siz'), description: t('settings.ekran_kartini_hic_kullanmaz_yavas'), tag: t('settings.sorun_giderme') },
];

/** Ses çıkışı kartlarının arama karşılığı (kartların kendisi ui/audioRouting.jsx'teki ikonlu listeden çizilir). */
const AUDIO_ROUTE_SEARCH_OPTIONS = [
  { value: 'phone', label: t('common.telefon'), ...AUDIO_ROUTE_TEXT.phone },
  { value: 'pc', label: 'DeX', ...AUDIO_ROUTE_TEXT.pc },
  { value: 'both', label: t('common.ikisi'), ...AUDIO_ROUTE_TEXT.both },
];

/**
 * Arama dizini: ayar kimliği → kartın içindeki seçenekler (bölümlerin `ChoiceGroup item=… options=…` eşlemesiyle birebir).
 * Yeni bir seçim grubu eklerken buraya da ekle: arama yalnız buradakileri bilir.
 */
export const SETTING_OPTIONS = {
  resolutionMode: RESOLUTION_OPTIONS,
  customDpi: DPI_OPTIONS,
  targetDp: TARGET_DP_OPTIONS,
  fitMode: FIT_OPTIONS,
  sharpen: SHARPEN_OPTIONS,
  codec: CODEC_OPTIONS,
  fps: FPS_OPTIONS,
  bitrate: BITRATE_OPTIONS,
  windowLimit: WINDOW_LIMIT_OPTIONS,
  audioRoute: AUDIO_ROUTE_SEARCH_OPTIONS,
  windowingMode: WINDOWING_MODE_OPTIONS,
  handoffWindowing: HANDOFF_OPTIONS,
  handoffPrelanding: PRELANDING_OPTIONS,
  appClosed: APP_CLOSED_OPTIONS,
  windowClose: WINDOW_CLOSE_OPTIONS,
  tcpipOnExit: TCPIP_EXIT_OPTIONS,
  panicHotkey: PANIC_HOTKEY_OPTIONS,
  showHotkey: SHOW_HOTKEY_OPTIONS,
  closeAction: CLOSE_ACTION_OPTIONS,
  clipboardMode: CLIPBOARD_OPTIONS,
  windowsNotificationsLevel: NOTIFICATION_LEVEL_OPTIONS,
  palette: PALETTE_OPTIONS,
  theme: THEME_OPTIONS,
  gpuPreference: GPU_OPTIONS,
};

// ───────────────────────────────────────────────────────────────────────────────────────── Değer okumaları

const labelOf = (options, value) => options.find((option) => option.value === value)?.label ?? '';

const DEFAULTS = {
  dynamic_resolution_enabled: true,
  resolution_mode: 'dynamic_fix',
  video_codec: 'auto',
  max_fps: 60,
  video_bit_rate: 8_000_000,
  sharpening_mode: 'adaptive',
  screen_off_while_mirroring: false,
  audio_output_mode: 'pc',
  windowing_mode: 'hybrid_auto',
  phone_handoff_windowing: 'fullscreen',
  density_refresh_hard: false,
  windows_notifications: false,
  windows_notifications_level: 'important',
  audio_sync_offset_ms: 0,
};

/** `live` (canlı ayar, eksik olabilir) → anahtar için değer; yoksa backend varsayılanı. */
export const settingValue = (live, key) => (live && live[key] !== undefined ? live[key] : DEFAULTS[key]);

/** Genel Bakış ve dar ekran listesi için bir bölümün tek satırlık özeti. `codecs`: telefonun ve bilgisayarın codec raporu (videoCodecStore). */
export function sectionSummary(sectionId, live, codecs = null) {
  const get = (key) => settingValue(live, key);
  switch (sectionId) {
    case 'display': {
      const dpi = Number(get('custom_dpi')) > 0 ? `${get('custom_dpi')} DPI` : Number(get('target_dp')) > 0 ? `${get('target_dp')} dp` : t('settings.oto_yogunluk');
      return `${labelOf(RESOLUTION_OPTIONS, get('resolution_mode')) || t('settings.dinamik')} · ${dpi}`;
    }
    case 'stream': {
      const chosen = get('video_codec');
      const used = codecs?.used?.[chosen] ?? chosen;
      const codec = CODEC_NAMES[chosen] ? [chosen, ...(used === chosen ? [] : [used])].map((c) => CODEC_NAMES[c]).join(' → ') : t('common.oto');
      return `${codec} · ${get('max_fps')} FPS · ${Math.round(get('video_bit_rate') / 1_000_000)} Mbps`;
    }
    case 'audio':
      return { pc: 'DeX', phone: t('common.telefon_2'), both: t('common.ikisi') }[get('audio_output_mode')] || 'DeX';
    case 'windows': {
      const mode = { eco: t('settings.eko'), independent: t('settings.bagimsiz_2'), hybrid_auto: t('settings.hibrit') }[get('windowing_mode')] || t('settings.hibrit');
      return `${mode} · ${get('phone_handoff_windowing') === 'freeform' ? t('settings.serbest_aktarim') : t('settings.tam_ekran_aktarim')}`;
    }
    case 'notifications':
      return get('windows_notifications') ? labelOf(NOTIFICATION_LEVEL_OPTIONS, get('windows_notifications_level')) : t('common.kapali_2');
    case 'appearance':
      return SECTIONS.appearance.subtitle;
    case 'power':
      return get('screen_off_while_mirroring') ? t('settings.telefon_ekrani_kararir') : t('settings.telefon_ekrani_acik');
    default:
      return '';
  }
}

// ───────────────────────────────────────────────────────────────────────────────────────── Profiller

/**
 * Tek tıkla uygulanan hazır profiller. Yama TEK atomik kayıt olarak gider; yalnız akışı etkileyen birkaç anahtar değişir
 * (DPI, tema, ses, pencere davranışı gibi kişisel tercihlere dokunulmaz).
 */
export const PROFILES = [
  {
    id: 'balanced',
    label: t('common.dengeli'),
    tagline: t('settings.gunluk_kullanim'),
    description: t('settings.akici_60_fps_ve_temiz_metin_pil_ve'),
    patch: {
      video_codec: 'auto', max_fps: 60, video_bit_rate: 8_000_000, sharpening_mode: 'adaptive',
      dynamic_resolution_enabled: true, screen_off_while_mirroring: false,
    },
  },
  {
    id: 'clarity',
    label: t('settings.maksimum_netlik'),
    tagline: t('settings.metin_ve_tasarim_isleri'),
    description: t('settings.h_265_16_mbps_ve_ultra_keskinlik_en'),
    patch: {
      video_codec: 'h265', max_fps: 60, video_bit_rate: 16_000_000, sharpening_mode: 'ultra',
      dynamic_resolution_enabled: true, screen_off_while_mirroring: false,
    },
  },
  {
    id: 'battery',
    label: t('settings.pil_isi_2'),
    tagline: t('settings.uzun_oturumlar'),
    description: t('settings.30_fps_dusuk_bit_hizi_ve_karartilmis'),
    patch: {
      video_codec: 'auto', max_fps: 30, video_bit_rate: 4_000_000, sharpening_mode: 'off',
      dynamic_resolution_enabled: false, screen_off_while_mirroring: true,
    },
  },
  {
    id: 'lowdata',
    label: t('settings.zayif_ag'),
    tagline: t('settings.wi_fi_mobil_baglanti'),
    description: t('settings.h_265_ile_2_mbps_en_dusuk_bant'),
    patch: {
      video_codec: 'h265', max_fps: 30, video_bit_rate: 2_000_000, sharpening_mode: 'adaptive',
      dynamic_resolution_enabled: false, screen_off_while_mirroring: false,
    },
  },
];

const normalizeSharpen = (value) => (value === 'smart' ? 'adaptive' : value);

/** Canlı ayarlar bir profilin TÜM anahtarlarıyla eşleşiyorsa o profilin kimliği; aksi hâlde 'custom'. */
export function activeProfileId(live) {
  if (!live) return 'custom';
  for (const profile of PROFILES) {
    const matches = Object.entries(profile.patch).every(([key, value]) => {
      const current = key === 'sharpening_mode' ? normalizeSharpen(settingValue(live, key)) : settingValue(live, key);
      return current === value;
    });
    if (matches) return profile.id;
  }
  return 'custom';
}

// ───────────────────────────────────────────────────────────────────────────────────────── Öneriler

/**
 * Mevcut ayarlardan çıkan kısa, eyleme dönük öneriler (en çok `limit`). Her biri ya tek tıkla uygulanan bir `patch` ya da
 * bir bölüme gitme (`section`) eylemi taşır; uyarılar (warn) önce gelir.
 */
export function recommendations(live, { limit = 3, codecs = null } = {}) {
  if (!live) return [];
  const out = [];
  const fps = Number(settingValue(live, 'max_fps'));
  const bitrate = Number(settingValue(live, 'video_bit_rate'));

  if (settingValue(live, 'density_refresh_hard')) {
    out.push({
      id: 'hard-refresh', tone: 'warn', title: t('settings.sert_yenileme_acik'),
      body: t('settings.dpi_degisince_uygulamalarin_sureci'),
      action: { label: t('common.kapat'), patch: { density_refresh_hard: false } },
    });
  }
  if (bitrate > 0 && bitrate <= 2_000_000 && fps >= 60) {
    out.push({
      id: 'low-bitrate-high-fps', tone: 'warn', title: t('settings.dusuk_bit_hizi_60_fps'),
      body: t('settings.2_mbps_de_60_kare_goruntude_blok_ve'),
      action: { label: t('settings.8_mbps_yap'), patch: { video_bit_rate: 8_000_000 } },
    });
  }
  if (!settingValue(live, 'dynamic_resolution_enabled') && ['dynamic', 'dynamic_fit', 'dynamic_fix'].includes(settingValue(live, 'resolution_mode'))) {
    out.push({
      id: 'real-resolution-off', tone: 'info', title: t('settings.gercek_cozunurluk_kapali'),
      body: t('settings.pencereyi_buyuttugunuzde_goruntu'),
      action: { label: t('common.ac'), patch: { dynamic_resolution_enabled: true } },
    });
  }
  // Not where "Automatic" takes H.264 as well: this phone has no chip for H.265, or this computer cannot decode it.
  if (settingValue(live, 'video_codec') === 'h264' && codecs?.used?.auto !== 'h264') {
    out.push({
      id: 'codec-h264', tone: 'info', title: t('settings.h_265_daha_keskin_metin_verir'),
      body: t('settings.h_264_yalnizca_eski_donanimlar'),
      action: { label: t('settings.otomatik_yap'), patch: { video_codec: 'auto' } },
    });
  }
  if (settingValue(live, 'audio_output_mode') === 'both' && Number(settingValue(live, 'audio_sync_offset_ms')) === 0) {
    out.push({
      id: 'audio-sync', tone: 'info', title: t('settings.ikisi_icin_ses_ince_ayari'),
      body: t('settings.telefon_ve_dex_sesi_arasinda_yanki'),
      action: { label: t('settings.ayara_git'), section: 'audio' },
    });
  }
  const rank = { warn: 0, info: 1 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]).slice(0, limit);
}

// ───────────────────────────────────────────────────────────────────────────────────────── Yerleşim

export const NARROW_MAX_PX = 560;
export const RAIL_MAX_PX = 780;

/**
 * Pencere genişliğinden yerleşim: `wide` (etiketli kenar çubuğu, DeX/masaüstü) · `rail` (yalnız ikonlu ray, orta pencere) ·
 * `narrow` (telefon: kategori listesi → ayrıntı sayfası, geri düğmesiyle).
 */
export function layoutForWidth(width) {
  if (!(width > 0)) return 'wide';
  if (width < NARROW_MAX_PX) return 'narrow';
  if (width < RAIL_MAX_PX) return 'rail';
  return 'wide';
}
