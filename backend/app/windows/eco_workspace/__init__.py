"""Eco Workspace — N adet Android task'ının TEK bir paylaşımlı VirtualDisplay
ve TEK bir MediaCodec/encoder oturumunu paylaşarak freeform pencereler olarak
yaşadığı mod (Karar: Hibrit Pencereleme Faz 3, bkz.
HIBRIT_WINDOWING_VE_TOMURCUK_MIMARISI_PLANI.md §4.1).

Sorumluluk sınırı: bu modül SADECE paylaşımlı VD'nin yaşam döngüsünü ve
içindeki task'ların launch/resize/remove işlemlerini yönetir. WindowManager
tek bir WindowSession ile (workspace_id="eco" işaretli) bunu temsil eder —
TitleBar, focus, minimize gibi her şey mevcut kod yollarından değişmeden
geçer; sadece video KAYNAĞI N görev arasında paylaşılır.

DURUM (gerçek cihaz doğrulaması gerekli): `--activity-launch-bounds` CLI
flag'inin var olup olmadığı ve `dumpsys activity`'nin bounds'u tam olarak bu
regex ile eşleşip eşleşmeyeceği doğrulanmadı. Kod bunu İYİMSER DENE + ÖLÇ +
KANITLANMIŞ FALLBACK'E DÜŞ deseniyle (capability_probe.py'nin encoder_limit
önbellekleme deseninin aynısı) baştan güvenli hale getirdi; ilk gerçek cihaz
turunda tek doğrulanması gereken budur.
"""
from .geometry import ANCHOR_MARKER, MemberCheck, TaskBounds
from .manager import EcoWorkspaceManager

__all__ = ["ANCHOR_MARKER", "EcoWorkspaceManager", "MemberCheck", "TaskBounds"]
