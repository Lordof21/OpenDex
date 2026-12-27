> **Language note:** Turkish (translation is on the [roadmap](../ROADMAP.md)). Design of the game controls: keyboard, mouse and game controller in one layout.

# Oyun kumandası: tuş düzeni ve oyun kolu, tek sistem

Durum: 2026-12-27 · Kapsam: `frontend/src/keymapper/*`, `frontend/src/gamepad/*`, `backend/app/input/gamepad.py`

## 1. Söz

> Oyunu aç, tuşa ya da kola bas, oyna. Bir düğmeyi ayarlamak için ona dokun; ayarı yanı başında açılır.

## 2. Tek fikir: nokta bir tane, girişi iki tane

Ekrandaki her **nokta** oyunun bir düğmesidir (Zıpla). Bir noktanın iki **girişi** vardır: klavye/fare ve kol. İkisi aynı noktaya basar.
Bu yüzden kol için ayrı bir düzen, ayrı bir düzenleyici ya da ayrı bir şablon yoktur.

| Nokta | Klavye / fare | Kol |
|---|---|---|
| Düğme | bir tuş, fare düğmesi ya da tekerlek | bir düğme ya da tetik |
| Hareket | WASD / ESDF / oklar, yavaş yürü tuşu | bir çubuk; itme miktarı yürüyüş hızıdır |
| Bakış | fare | bir çubuk; itme miktarı dönüş hızıdır |

**Rozetler eldeki aracı gösterir.** Son dokunulan klavyeyse `Space`, kolsa `A` (PlayStation kolunda `✕`) yazar. Ayarı yoktur.

## 3. Kol iki yoldan gider

| | Gerçek kol | Dokunuş |
|---|---|---|
| Telefon ne görür | takılı bir Xbox kolu | ekrana basan parmaklar |
| Hangi oyun | kol destekleyen | hepsi |
| Düzen gerekir mi | hayır | evet |
| Koşul | Android 15+ ve telefonun izni | yok |

**Otomatik** (varsayılan): düzende kola atanmış bir nokta varsa dokunuş, yoksa gerçek kol. Uygulama başına değiştirilebilir:
Otomatik / Gerçek kol / Dokunuş / Kapalı. Telefon gerçek kola izin vermezse bir kez söylenir ve dokunuş kullanılır.

**Sanal kol.** Kolu olmayan ekrandaki kolu fareyle kullanır. Aynı yoldan gider, aynı ayara uyar. Kol takılıysa ekrandaki onun aynasıdır:
basılan yanar. "Kol mu bozuk, oyun mu desteklemiyor" sorusunun cevabı budur; ayrı bir deneme ekranı yoktur.

## 4. Düzenleyici

Telefon uygulamasındaki kapsülün dili: **tek gövde**. Eskiden üç yüzen pencere (çubuk, palet, denetçi), 14 düğme ve üç kip vardı.

### Kapsül (altta, ortada, 48 px)

```
( ↶  ↷ │ ＋ Düğme   ✥ Hareket   ◎ Bakış │ ▶ Dene │ ⋯ │ Bitti )
```

- Hareket ve Bakış birer tanedir: varken düğmesi onu seçer.
- Dar pencerede yazılar kalkar, simgeler kalır (adları ipucunda ve ekran okuyucuda).
- Boş düzende kapsülün üstünde tek cümle ve iki düğme: `Şablon seç` · `Düğme ekle`.

### Bir noktaya basınca kapsül o noktanın paneline büyür

```
Zıpla ✎                                    ⧉   🗑   ✕
[ ⌨  Space            ]  [ 🎮  A                  ]
( Basılı tut │ Bas-aç )
Ayrıntı ⌄      konum, halka, etkin
```

- Panel seçilen noktanın üstüne gelecekse kapsül üst kenara geçer. Sürüklerken kapsül solar: parmak neredeyse orası görünür.
- **Dinleme tektir.** Yeni bir nokta hemen dinler: klavyeye basılırsa klavye girişi, kola basılırsa kol girişi dolar. İkisi art arda
  basılabilir. Hangi girişe tıklandığı önemli değildir. `Esc` bitirir.
- Girişe basınca kendi sayfası açılır: neyin değiştiği, şimdiki değer, tek yapılacak iş (bas ya da listeden seç). Seçince noktaya döner.
  Sol tık yalnız listeden atanır; boş yere sol tık "geri" demektir.
- Her panelin sol üstünde yuvarlak geri düğmesi vardır. Gövde kaydırılmaz; içerik yalnız alçak pencerede, başlığın altında kayar.
- Çakışma, girişin altında tek satırdır ve öteki noktayı adıyla söyler: `Space, "Koş" noktasında da var`. Satıra basmak oraya götürür.

### ⋯ düzenin tamamı

Dört başlık, bir seferde biri açık: **Şablonlar** · **Kol** (yol, sanal kol, boş girişleri doldur) · **Görünüm** (rozet boyutu,
saydamlık, adlar, bakış alanı, ızgara, hizaya yapış) · **Düzen** (açık/kapalı, bu pencereye özel, dışa/içe aktar, kopyala, temizle).

### Dene

Tek kip. Tuşlar, fare ve kol gerçekten telefona gider, basılan nokta yanar, kapsülde yalnız `Denemeyi bitir` kalır. Eski "Test"
(telefona gitmeyen) kaldırıldı: iki kip arasındaki farkı anlatmak, faydasından pahalıydı.

## 5. Hareket dili

Kapsülden panele geçiş tek yaydır (`springSnappy`), yalnız `transform`, `opacity` ve `clip-path` oynar. Dinleyen giriş nefes alır,
dolunca bir kez vurur. Az hareket isteyen sistemde hepsi solmaya iner.

## 6. Hatalar

| Durum | Davranış |
|---|---|
| Pencere öne ya da arkaya geçti, sayfa odağı kaybetti | basılı her şey bırakılır, çubuklar ortalanır |
| Pencereden pencereye geçiş | telefondaki kol silinmez, boşa alınır: oyun "kol koptu" demez |
| Kol söküldü | her şey bırakılır, *"… bağlantısı kesildi"* |
| Telefon izin vermedi (`/dev/uhid`) | sunucuya kol hiç gönderilmez: sunucu bu hatada bütün pencereyi kapatırdı |
| Android 14 ve altı | "Gerçek kol" seçilemez, nedeni yazar (kol pencereye bağlanamaz, telefonun ekranına giderdi) |
| Düzenleyici açık | kol oyuna gitmez, yalnız atamaya yarar ("Dene" hariç) |
| İki kol | son dokunulan geçerlidir |
| Standart olmayan kol | düğmeler sıra numarasıyla okunur; dokunuş yolunda tek tek atanır |
| Çubuk kayıyor | %12 ölü bölge, dışındaki aralık yeniden 0–1'e yayılır |
| Klavye ve kol aynı noktaya basıyor | nokta, ikisi de bırakılınca kalkar |

## 7. Veri

Nokta: `{ id, type, key, pad, label, rx, ry, enabled, … }`. `pad`: düğmede `PadA` … `PadRight`, harekette ve bakışta
`left` / `right` (çubuk); yoksa `null`. Eski kayıtlar `pad: null` ile açılır, davranışları değişmez. Yeni noktalar ve şablonlar kol
girişiyle gelir. Seçilen yol `opendex_keymap_pad` içinde, uygulama paketine göre.

Telefona giden: `/ws/input` üstünde `{type: "pad", b, x, y, rx, ry, lt, rt}` ve `{type: "pad_off"}`; yanıt `{"pad": "ready" | "denied" | "old_android"}`.

## 8. Korunan kurallar

1. **Gördüğün yere vurur.** Kaplama videonun gerçekten çizildiği dikdörtgene oturur (`fitRect`); çizilen halka gerçek menzildir.
2. Fare bakışında hareket kaybolmaz: parçalanır, kesir taşınır, kenarda parmak yeniden konur.
3. Her değişiklik geri alınır; kayıt otomatiktir. Bir sürükleme tek adımdır.
4. Her parmağın kendi numarası vardır (joystick 2, düğmeler 3–8, bakış 9).
5. Oyun kipinde Ctrl+W / Ctrl+M oyuna gider. Ctrl fareyi bırakır, bu yüzden Ctrl, Esc ve Meta atanamaz.
