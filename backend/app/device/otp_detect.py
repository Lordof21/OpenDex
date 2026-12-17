"""The one-time code in a notification, for the "Copy" button of the Windows notification. Pure text, no I/O.

A number counts only when (1) a word that announces a code stands near it and (2) it does not look like something else: an
amount, a card number, a date, a time, a phone number, part of a link. When in doubt there is no button — a wrong number on the
clipboard is worse than no number.
"""
from __future__ import annotations

import re

_MAX_TEXT = 1200  # a code is announced at the start of a message
_MAX_DISTANCE = 60  # characters between the announcing word and the number

# Matched against folded text (see _fold), so they are written without Turkish dotted letters.
_ANNOUNCES = re.compile(
    r"\b(?:kod(?:u|un|unuz|unuzdur|um)?|sifre(?:si|n|niz|nizdir)?|parola(?:n|niz)?|dogrulama|onay|guvenlik"
    r"|tek kullanimlik|pin|otp|2fa|code|passcode|verification|verify|one[- ]time|authentication|security)\b"
)
# "code" words that announce something else entirely.
_NOT_A_LOGIN_CODE = re.compile(
    r"\b(?:indirim|kupon|promosyon|promo|coupon|discount|voucher|takip|kargo|tracking|siparis|order|posta|postal|zip"
    r"|alan|area|referans|reference|conduct)\b"
)
# 4–8 digits, or the two-halves spelling "123 456" / "123-456"; a leading "G-" is Google's.
_NUMBER = re.compile(r"(?<![\w.,:/+*-])(?:G-)?(\d{3}[ -]\d{3}|\d{4}[ -]\d{4}|\d{4,8})(?![\w/+*]|[.,:-]\d)")
_URL = re.compile(r"(?:https?://|www\.)\S+")
_MONEY_AFTER = re.compile(r"^\s*(?:tl\b|try\b|lira|usd\b|eur\b|gbp\b|[₺$€£])")
_MONEY_BEFORE = re.compile(r"[₺$€£]\s*$")
_CARD_BEFORE = re.compile(r"(?:\*+|•+|x{3,}|son (?:4|dort) (?:hane(?:si)?|rakam(?:i)?)|ending(?: in)?|ile biten)\s*[:#]?\s*$")
_YEAR = re.compile(r"^(?:19|20)\d\d$")


def _fold(text: str) -> str:
    """Lower case with the Turkish letters flattened, same length as the input (positions stay valid)."""
    return text.translate(_FOLD).lower()


_FOLD = str.maketrans("İIıŞşĞğÜüÖöÇçÂâÎîÛû", "iiissgguuooccaaiiuu")


def find_otp(title: str | None, text: str | None) -> str | None:
    """The code as digits only ("123 456" → "123456"), or None."""
    message = f"{title or ''}\n{text or ''}"[:_MAX_TEXT]
    message = _URL.sub(lambda m: " " * len(m.group(0)), message)
    folded = _fold(message)
    if len(folded) != len(message):  # a character whose lower case is longer: work on the folded text alone
        message = folded

    words = [m.span() for m in _ANNOUNCES.finditer(folded)]
    if not words or _NOT_A_LOGIN_CODE.search(folded):
        return None

    best: tuple[int, str] | None = None
    for match in _NUMBER.finditer(message):
        start, end = match.span()
        before, after = folded[max(0, start - 40):start], folded[end:end + 12]
        if _MONEY_AFTER.match(after) or _MONEY_BEFORE.search(before) or _CARD_BEFORE.search(before):
            continue
        digits = re.sub(r"[ -]", "", match.group(1))
        distance = min(max(word_start - end, start - word_end, 0) for word_start, word_end in words)
        if distance > _MAX_DISTANCE:
            continue
        # "… updated in 2026": a bare year needs the word right beside it to be a code.
        if _YEAR.match(digits) and distance > 4:
            continue
        if best is None or distance < best[0]:
            best = (distance, digits)
    return best[1] if best else None
