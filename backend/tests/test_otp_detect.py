"""The "482913 · Copy" button: which number in a notification is a one-time code.

A missed code costs the user a glance at the phone. A WRONG code is worse: the button puts an amount, a card number or a
tracking number on the clipboard and the user pastes it into a login form. So most of this file is about what must NOT match.
"""
import pytest

from app.device.otp_detect import find_otp


@pytest.mark.parametrize(
    "title, text, code",
    [
        # Turkish, as banks and services write them
        ("Banka", "Doğrulama kodunuz: 482913", "482913"),
        ("Banka", "482913 doğrulama kodunuzdur. Kimseyle paylaşmayın.", "482913"),
        ("GARANTI", "Internet alisverisiniz icin sifreniz 771204", "771204"),
        ("Akbank", "Tek kullanımlık şifreniz: 093817", "093817"),
        ("e-Devlet", "Onay kodu 55321", "55321"),
        ("Trendyol", "Güvenlik kodunuz 9041. 3 dakika geçerlidir.", "9041"),
        ("Getir", "GİRİŞ KODUNUZ: 6612", "6612"),
        ("Turkcell", "PIN: 4477", "4477"),
        # English
        ("Google", "G-582094 is your Google verification code.", "582094"),
        ("GitHub", "Your GitHub authentication code is 30491826", "30491826"),
        ("Uber", "Your Uber code is 1234. Never share this code.", "1234"),
        ("Signal", "Your login code: 123-456", "123456"),
        ("WhatsApp", "WhatsApp code 123 456. Don't share it.", "123456"),
        ("Microsoft", "Use 7719034 as your one-time passcode", "7719034"),
        ("Steam", "2FA: 66120", "66120"),
        # the word is in the title, the number in the body
        ("Doğrulama kodu", "482913", "482913"),
        # other digits in the same message: the one next to the word wins
        ("Banka", "**** 4411 ile biten kartınızla 1.250,00 TL işlem için şifreniz 663092", "663092"),
        ("Banka", "12.03.2026 14:35 tarihli işleminizin doğrulama kodu: 118822", "118822"),
        ("Bank", "Your code is 551902. Questions? Call 0850 222 0 400", "551902"),
    ],
)
def test_finds_the_code(title, text, code):
    assert find_otp(title, text) == code


@pytest.mark.parametrize(
    "title, text",
    [
        # no word that announces a code
        ("Ahmet", "482913"),
        ("Ahmet", "Yarın 1530 gibi oradayım"),
        ("Takvim", "Toplantı 2026"),
        # money
        ("Banka", "Güvenlik uyarısı: hesabınızdan 4500 TL çekildi"),
        ("Bank", "Security alert: $1200 was charged"),
        ("Banka", "Onay bekleyen ödemeniz: 12500 ₺"),
        ("Banka", "Şifre ile yapılan işlem: 1.250,00 TL"),
        # card numbers
        ("Banka", "Şifreniz değişti. Kartınızın son 4 hanesi 4411"),
        ("Banka", "Güvenlik: **** 4411 numaralı kartınız kapatıldı"),
        ("Bank", "Verification needed for card ending in 4411"),
        # dates, times, years
        ("Hatırlatma", "Şifrenizi 12.03.2026 tarihinde değiştirdiniz"),
        ("Security", "Code of conduct updated in 2026"),
        ("Güvenlik", "Doğrulama 14:35 itibarıyla tamamlandı"),
        # codes that are not one-time codes
        ("Trendyol", "İndirim kodunuz: 2525 ile sepette fırsat"),
        ("Yemeksepeti", "Kupon kodu 100200"),
        ("Aras Kargo", "Kargo takip kodunuz: 88123456"),
        ("Shop", "Use promo code 445566 at checkout"),
        ("Shop", "Order code 7788990 has shipped"),
        ("PTT", "Posta kodu 34710 bölgesine teslimat"),
        ("Rehber", "Alan kodu 0212"),
        # too short, too long, part of something longer
        ("Banka", "Kod: 12"),
        ("Banka", "Kod: 123456789012"),
        ("Banka", "Kod için arayın: +905321234567"),
        ("Site", "Doğrulama için https://ornek.com/verify/482913 adresine gidin"),
        ("Dev", "code build-20260312a passed"),
        # the word is there but far away from any number
        ("Haber", "Güvenlik uzmanları yeni bir açık buldu. " + "x" * 120 + " Toplam 48291 cihaz etkilendi"),
        # nothing at all
        ("", ""),
        (None, None),
    ],
)
def test_leaves_everything_else_alone(title, text):
    assert find_otp(title, text) is None


def test_a_huge_body_is_cheap():
    assert find_otp("x", "kod " + "a" * 200_000) is None
