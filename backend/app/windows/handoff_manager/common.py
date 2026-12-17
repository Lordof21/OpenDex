"""Geometry records, small predicates and the logger shared by the parts of HandoffManager."""
from __future__ import annotations

import logging
from dataclasses import dataclass

from ..density_reconciler import DISABLED, KEPT_PLAYING, NO_PROCESS

log = logging.getLogger("app.windows.handoff_manager")

# Karar (gerçek cihaz logu, 2026-09-30): telefon ⟷ PC geçişinde yoğunluk artık
# BÖLÜNMEZ. Eski "Reverse/Stealth DPI" sanal ekranı önce telefonun DPI'ına (520) çekip görevi taşıyor, sonra hedefe
# indiriyordu. Taşıma ekran boyutunu da değiştirdiği için Android birçok uygulamayı (YouTube) 520'de yeniden kuruyor,
# ardından gelen 520→200 değişimini uygulama yeniden kurulmadan yaşıyordu: telefondan geri alınan pencere "büyük DPI"
# ile kalıyordu. Şimdi sanal ekran HEP pencerenin yoğunluğunda durur; taşıma boyut + yoğunluk değişimini TEK adımda
# taşır ve uygulama (kendisi ya da Android) bunu tek bir yeniden kurmayla karşılar. Kanıtlanamazsa
# density_reconciler.py bir kez, doğrulanmış olarak yeniler.
#
# İSTİSNA — PC'den "Telefona Aktar" (kaynak="pc"): yoğunluk telefona geçerken uygulamanın yaşayacağı bir yeniden kurma
# kaçınılmazdır (YouTube gibi uygulamalar arayüzünü doğum yoğunluğunda dondurur). Bunu telefonda, kullanıcının gözü önünde
# yaşatmak yerine ÖN-İNİŞ yapılır: sanal ekran PC perdesinin arkasında telefonun yoğunluğuna çekilir, uygulama orada
# uzlaştırılır (kendini kurdu / yerinde yeniden kuruldu / doğrulanmış süreç yeniden başlatma) ve görev ANCAK ondan sonra
# taşınır; taşıma yoğunluk-nötr olur. Ters yönde (reclaim) hâlâ tek adım: orada kullanıcı zaten PC penceresine bakıyor.

# İSTİSNA'NIN GENİŞLEMESİ — ön-iniş yalnız yoğunluğu değil, sanal ekranın BOYUTUNU da telefonunkine çeker. Yoğunluk telefona
# oturmuş ama ekran hâlâ DeX boyutunda (ör. 1920×1080 yatay) iken taşınan uygulama, telefonun dikey/dar ekranına ilk karede
# yanlış düzenle (tablet/yatay yerleşim, letterbox) iner ve kendini yeniden kuramayanlar öyle kalır. Telefonun W×H px + DPI'ı
# önce sanal ekranda, PC perdesinin arkasında oturur (tek atomik OPENDEX_RESIZE); görev ANCAK ondan sonra taşınır.
# Pencerenin kendi geometrisi `session.landing` defterinde durur ve geri alınırken (reclaim), görev dönmeden ÖNCE, hâlâ boş
# olan ekrana geri yazılır.


@dataclass(frozen=True, slots=True)
class Geometry:
    """A virtual display's size (Android px) and density."""

    width: int
    height: int
    dpi: int


@dataclass(frozen=True, slots=True)
class Landing:
    """A pre-landing that resized a window's display: ``window`` is what the PC window needs (restored on reclaim),
    ``landed`` what the display was given (the phone's own geometry)."""

    window: Geometry
    landed: Geometry


# Pre-landing outcomes after which the app was NOT rebuilt: no new first frame to wait for.
_NOT_REBUILT = (KEPT_PLAYING, DISABLED, NO_PROCESS)


def _fits_display(bounds: tuple[int, int, int, int], size: tuple[int, int], tolerance: float = 0.06) -> bool:
    """A task box fills a display of ``size`` (orientation aside): a window's insets are not the display's size."""
    bw, bh = sorted((bounds[2] - bounds[0], bounds[3] - bounds[1]))
    dw, dh = sorted(size)
    return abs(bw - dw) <= dw * tolerance and abs(bh - dh) <= dh * tolerance


# Legacy helper for tests / fast-path; actual handoff uses dynamic web_inspector.inspect_app_runtime
def is_web_rendered_app(package: str | None) -> bool:
    """True if the package name indicates a web browser (fallback check)."""
    if not package:
        return False
    pkg = package.lower()
    return any(name in pkg for name in ("chrome", "browser", "firefox", "chromium"))
