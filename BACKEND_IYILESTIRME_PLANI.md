# Arka uç iyileştirme planı

**Tarih:** 2026-12-10
**Kaynak:** [BACKEND_DEVICE_WINDOWS_RAPORU.md](BACKEND_DEVICE_WINDOWS_RAPORU.md) ve kullanıcının X düğmesi ayarı isteği.
**Başlangıç durumu:** arka uç 3003 test geçiyor, 88 atlanıyor.

## Kural

Her değişiklik ya bir hatayı kapatır ya da kodu **azaltır**. Yeni katman, taban sınıf veya sarmalayıcı eklenmez. Her hata düzeltmesinin bir testi olur. Commit atılmaz.

## Yapılacaklar (sırayla)

### 1. X'e basınca ne olsun (yeni ayar, H2 ile birlikte)

- Tek ayar: `window_close_action` = `keep` (telefonda açık kalsın, varsayılan) veya `close` (uygulama kapansın).
- Hem sanal ekran penceresinde hem Workspace'te aynı sonuç.
- Eski `OPENDEX_CLOSE_KEEPS_APP` ortam ayarı kalkar. Tek kaynak kullanıcı ayarı olur.
- Ayar yalnız kullanıcının X'ine uygulanır. "Bağlantıyı kes" ve çıkış uygulamaları kapatmaz.
- Telefona alınmış (park edilmiş) uygulamaya X hiç dokunmaz.

### 2. Gerçek hatalar

| # | Düzeltme |
|---|---|
| H1 | Taşıma başarısızsa "aktarıldı" denmez; ön yüz de iyimser durumu geri alır |
| H3 | `stealth_phase` her çıkış yolunda kapanır |
| H4 | Yeniden bağlanma görevi `stop()` ile iptal edilir |
| H5 | Gürültü filtreleri yalnız sistem bildirimlerine uygulanır |
| H6 | "Okundu" bilgisi içerik değişmedikçe korunur |
| H7 | Günlükte yalnız site adı |
| H8 | Workspace ve popout kullanıcının fps / bit hızı / codec ayarını kullanır |
| H9 | Başarı günlüğü yalnız yanıt gelince yazılır (dönüş değeri **değişmez**, aşağıya bakın) |
| H10 | Kapanan sekmenin bütün kayıtları silinir |
| H11 | İptal edilen `adb` süreci öldürülür; `adb` yoksa `AdbError` |
| H12 | Okunamayan MIUI bilgisi önbelleğe yazılmaz |
| yeni | `monkey --display` yedeği kaldırılır: telefonda doğrulandı, böyle bir seçenek yok |

**H9 için not:** Rapor dönüş değerinin de düzeltilmesini ima ediyordu. Bunu yapmıyorum. `False` dönerse aktarım tarayıcı sürecini yeniden başlatıyor; meşgul bir sayfa yüzünden kullanıcının sekmeleri sıfırlanırdı.

### 3. Sadeleştirme (net satır azaltır)

- Ölü kod: `app_continuity.py`, `is_window_at_root`, `sync_display0_focus`, `web_inspector` içindeki ölü alanlar ve test-only fonksiyon, `smooth_fps_transition`.
- T4 (dar kapsam): başlatıcı bileşeni bulma tek fonksiyon.
- T6: Workspace kendi görev bloğu ifadesi yerine `task_windowing`'inkini kullanır.
- T7: CDP'de soket adresi ve yanıt okuma birer yardımcıya iner.
- T8: daemon istemcisinde kimlik doğrulama tek fonksiyon; "jar eski" bloğu tek yardımcı.
- T9: `is_wireless(serial)` tek yerde, mDNS dahil.
- Bayat yorumlar.

## Bilerek yapılmayacaklar

Rapordaki bu önerileri yeniden inceleyince kazanç, maliyeti karşılamıyor:

| Madde | Neden |
|---|---|
| T1, T2 (durum ve oturum sahibi sınıf) | 11 yazma noktasının her birinin yan etkisi farklı. Araya sınıf koymak katman ekler. Somut hataları (H1, H2, H3) doğrudan kapatmak yeterli |
| T5 (`task_locator.py`) | 26 içe aktarma ve onlarca test yaması değişir, davranış kazancı yok |
| T10 (`DeviceLease` taban sınıfı) | Üç kiralamanın kuralları farklı; ortak taban tam olarak istenmeyen "lazanya" olur |
| T11 (katman yönü) | Dosya taşımak gerekir; çalışma anında döngü yok |
| `cdp` paketine bölme, uzun fonksiyonları parçalama | Davranış kazancı yok, risk yüksek. Telefonda doğrulama imkânı olan ayrı bir turda yapılmalı |

**Küçültme sorunu:** Kod incelemesine göre kendiliğinden düzeliyor (bekçi görevi birkaç saniye içinde pencereyi yeniden "telefonda" işaretliyor). Telefonda boş görüntü görülürse ayrıca ele alınır.

## Doğrulama

Her bölümden sonra ilgili testler, en sonda arka uç ve ön yüz testlerinin tamamı. Telefonda deneme kullanıcıya kalır.

---

## Sonuç (2026-12-10)

Plandaki üç bölümün tamamı yapıldı. Commit atılmadı.

**Doğrulama:** arka uç 3015 test geçti (88 atlandı), ön yüz 3056 test geçti, ön yüz derlendi. Telefonda deneme **yapılmadı**.

**Satır sayısı (dürüst hesap):**

| Alan | Eklenen | Silinen |
|---|---|---|
| Uygulama kodu (`app_continuity.py` hariç) | 359 | 356 |
| `app_continuity.py` | 0 | 673 |
| Testler | 257 | 51 |

Yani hata düzeltmeleri ve yeni ayar, tekrar temizliğinin sildiği kadar satır ekledi. Net azalma ölü dosyadan geliyor. İlk rapordaki "350-500 satır sadeleşme" tahmini, bilerek yapılmayan büyük maddeleri de sayıyordu.

**Plandan sapmalar / yolda bulunanlar:**

- H12 ve H9 planlandığı gibi. H9'da dönüş değeri bilerek değişmedi.
- "Bağlantıyı kes" önceden Workspace uygulamalarını da zorla durduruyordu. Artık durdurmuyor.
- Daemon istemcisi "task-142" gibi bir kimliği artık rakama süzmüyor, reddediyor. Testlerdeki uydurma kimlikler sayıya çevrildi.
- `docs/api`, `docs/CONFIGURATION.md` ve ekran görüntüsü örnek verisi kendi üreticileriyle yenilendi.

## Telefonda denenecekler

1. Ayar **Telefonda açık kalsın** iken: bir sanal ekran penceresinde ve bir Workspace penceresinde X. Uygulama telefonda Son Kullanılanlar'da durmalı, açınca tam ekran gelmeli (küçük kutu veya bozuk yoğunluk olmamalı).
2. Ayar **Uygulama kapansın** iken aynı ikisi. Uygulama Son Kullanılanlar'dan gitmeli. Workspace'te `am stack remove` ilk kez kullanılıyor; telefonda komutun varlığı doğrulandı, davranışı denenmedi.
3. Telefona aktar: normal aktarım eskisi gibi çalışmalı.
4. Workspace açın: ayarlardaki fps ve codec uygulanmalı.
5. Tarayıcı penceresi: aktar ve geri al; sayfa konumu korunmalı.
