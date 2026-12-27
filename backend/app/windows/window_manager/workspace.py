"""WindowManager, moving an app between places: handoff / reclaim and the Eco Workspace."""
from __future__ import annotations

import asyncio
import uuid

from ...events import spawn_background
from ...logging_config import window_logger
from ...schemas import (
    WindowHandle,
    WindowState,
)
from ..eco_workspace import MemberCheck
from ..mirror_packages import is_internal_package
from .session import WindowSession


class WorkspaceMixin:
    # ------------------------------------------------------------------ continuity, handoff & reclaim
    # See handoff_manager.py — HandoffManager shares this instance's
    # `_sessions` dict by reference and reads `_serial` live via a getter, so
    # it always observes the exact state these locked wrappers are guarding.

    async def handoff_window_to_phone(self, window_id: str, windowing: str | None = None, prelanding: str | None = None) -> bool:
        """PC ➔ phone handoff, Stealth DPI (see HandoffManager.handoff_to_phone).

        `windowing` ("fullscreen" | "freeform"): how THIS handoff lands on the phone; None = the user's setting
        (`phone_handoff_windowing`). `prelanding` ("auto" | "on" | "off"): the window's own pre-landing choice; None = the
        user's setting (`handoff_prelanding`). A Workspace member has no display of its own to land: it never pre-lands.

        Eco Workspace üyesi ise TEK fark: görev telefona "park edilir" (yeri korunur) —
        bkz. TaskTeleporter.workspace_to_phone. Çağıran için fiil aynıdır (tek buton)."""
        async with self._lock:
            await self._revive_workspace_locked()
            session = self._sessions.get(window_id)
            if session is not None and session.state.workspace_id == "eco":
                return await self._teleporter.workspace_to_phone(window_id, windowing=windowing)
            return await self._handoff.handoff_to_phone(window_id, windowing=windowing, prelanding=prelanding)

    async def reclaim_window(
        self, window_id: str, bounds: tuple[int, int, int, int] | None = None, requested: tuple[int, int, int] | None = None,
    ) -> bool:
        """Phone ➔ PC reclaim, Stealth DPI (see HandoffManager.reclaim). Görev DOĞDUĞU YERE
        döner: Eco Workspace üyesi park edildiği slota (`bounds` frontend'de sürüklenmişse
        yeni slot), bağımsız pencere kendi VD'sine."""
        async with self._lock:
            return await self._reclaim_locked(window_id, bounds, requested)

    async def _reclaim_locked(
        self, window_id: str, bounds: tuple[int, int, int, int] | None = None, requested: tuple[int, int, int] | None = None,
    ) -> bool:
        """reclaim_window'un KİLİTSİZ gövdesi. asyncio.Lock reentrant DEĞİL: kilidi zaten tutan
        bir yol (open_window → _reuse_existing_window_if_open) public sarmalayıcıyı çağırırsa
        kendi kilidinde sonsuza dek bekler — bu yüzden onlar BUNU çağırır."""
        session = self._sessions.get(window_id)
        if session is not None and session.state.workspace_id == "eco":
            await self._revive_workspace_locked()
            return await self._teleporter.phone_to_workspace(window_id, bounds)
        geometry = None
        if requested is not None:
            from ..handoff_manager import Geometry
            geometry = Geometry(*requested)
        return await self._handoff.reclaim(window_id, geometry)

    def _schedule_eco_member_on_phone(self, window_id: str) -> None:
        """HandoffManager'ın Display 0 odak olayı / watchdog'u bir Workspace üyesinin
        telefonda göründüğünü bildirdiğinde çağrılır (kilitsiz, olay bağlamı). İş, açık
        kullanıcı isteklerinden ayrı bir görevde ve KİLİT ALTINDA yapılır."""
        spawn_background(self._eco_member_on_phone_locked(window_id), name=f"eco-on-phone-{window_id}")

    async def _eco_member_on_phone_locked(self, window_id: str) -> None:
        try:
            async with self._lock:
                session = self._sessions.get(window_id)
                if session is None or session.state.workspace_id != "eco" or session.state.handoff_to_phone:
                    return  # bu arada kapandı / açık istek zaten park etti (idempotent)
                if self._handoff.is_package_held(session.state.package) or self._workspace_dead():
                    return  # the shared display died (link drop) while this waited for the lock: the heal brings the app back
                await self._teleporter.workspace_to_phone(window_id, already_on_phone=True)
        except Exception:
            window_logger(__name__, window_id).exception("[Handoff] eco üyesi telefonda tespit edildi ama park edilemedi")

    # ------------------------------------------------------------------ eco workspace & teleportation
    # See eco_workspace.py / task_teleporter.py — same "shares this instance's
    # _sessions dict by reference" contract as handoff_manager.py above.

    async def open_window_in_workspace(self, package: str) -> WindowHandle:
        """PC'de paylaşımlı Eco Workspace'te yeni bir freeform pencere açar —
        workspace zaten ayaktaysa YENİ ENCODER MALİYETİ YOK (Karar: Hibrit
        Pencereleme Faz 3).

        An app that is open in OpenDeX already is never started a second time (Android would only move its one task here and leave
        the old window empty): its window joins the Workspace, a member comes to the front."""
        async with self._lock:
            await self._revive_workspace_locked()
            existing = self.get_session_by_package(package)
            if existing is not None and not is_internal_package(package):
                wid = existing.state.window_id
                if not await self._join_workspace_locked(existing):
                    await self._eco_workspace.verify_member(wid, bring_to_front_if_healthy=True)
                    self._sync_task_state(wid)
                return self._member_handle(existing)
            window_id = uuid.uuid4().hex[:12]
            ws_url, stream_w, stream_h, bounds = await self._eco_workspace.open_in_workspace(package, window_id)
            return self._register_eco_member(window_id, package, ws_url, stream_w, stream_h, bounds)

    def _register_eco_member(
        self, window_id: str, package: str, ws_url: str, stream_w: int, stream_h: int,
        bounds: tuple[int, int, int, int],
    ) -> WindowHandle:
        """Workspace'e az önce kaydolmuş bir task için WindowState/WindowSession kurar
        (open_window_in_workspace ve adopt_phone_app_into_workspace ortak kuyruğu)."""
        task = self._eco_workspace.get_task(window_id)
        scale = list(task.render_scale) if task else [1.0, 1.0]
        self._z_counter += 1
        state = WindowState(
            window_id=window_id, package=package,
            width=stream_w, height=stream_h, z_index=self._z_counter,
            display_mode="windowed", focused=True, ws_url=ws_url,
            display_id=self._eco_workspace.display_id,
            workspace_id="eco", task_bounds=list(bounds),
            workspace_vd_w=self._eco_workspace.vd_w,
            workspace_vd_h=self._eco_workspace.vd_h,
            render_scale=scale,
            task_density=task.density if task else None,
            task_density_mode=task.density_mode if task else None,
        )
        session = WindowSession(
            state=state, server=self._eco_workspace.server,
            target_display_w=stream_w, target_display_h=stream_h,
            stream_w=stream_w, stream_h=stream_h,
            dpi=self._settings.ECO_WORKSPACE_DPI,
            max_fps=self._eco_workspace.max_fps,
            video_bit_rate=self._eco_workspace.video_bit_rate,
            max_size=0,
        )
        self._sessions[window_id] = session
        return WindowHandle(
            window_id=window_id, package=package, ws_url=ws_url,
            display_w=self._settings.ECO_WORKSPACE_DISPLAY_W,
            display_h=self._settings.ECO_WORKSPACE_DISPLAY_H,
            workspace_id="eco", task_bounds=list(bounds),
            render_scale=scale,
            task_density=task.density if task else None,
            task_density_mode=task.density_mode if task else None,
        )

    async def _join_workspace_locked(self, session: WindowSession) -> bool:
        """An app OpenDeX already has goes into the Workspace by the direct way: a parked member returns to its place, a window
        of its own is docked. False: it is a live member, there is nothing to move."""
        wid = session.state.window_id
        if session.state.workspace_id is None:
            await self._teleporter.dock_to_workspace(wid)
        elif session.state.handoff_to_phone or self._is_parked_member(wid):
            await self._teleporter.phone_to_workspace(wid)
        else:
            return False
        return True

    def _member_handle(self, session: WindowSession) -> WindowHandle:
        state = session.state
        return WindowHandle(
            window_id=state.window_id, package=state.package, ws_url=state.ws_url or "",
            display_w=state.workspace_vd_w or self._settings.ECO_WORKSPACE_DISPLAY_W,
            display_h=state.workspace_vd_h or self._settings.ECO_WORKSPACE_DISPLAY_H,
            workspace_id="eco", task_bounds=state.task_bounds, render_scale=state.render_scale,
            task_density=state.task_density, task_density_mode=state.task_density_mode,
        )

    async def adopt_phone_app_into_workspace(self, package: str) -> WindowHandle:
        """"Buraya Yolla": telefonun Display 0'ında şu an çalışan bir uygulamayı Eco Workspace'e
        alır. Uygulama OpenDeX'te zaten bir pencereyse doğru mevcut yola yönlendirilir:
        park edilmiş Workspace üyesi → phone_to_workspace, telefondaki bağımsız pencere →
        dock_to_workspace (doğrudan kenar; reclaim + dock'un iki adımlı VD döngüsü yok)."""
        async with self._lock:
            await self._revive_workspace_locked()
            existing = self.get_session_by_package(package)
            if existing is not None:
                if not existing.state.handoff_to_phone:
                    raise RuntimeError(f"{package} zaten OpenDeX'te açık ({existing.state.locus}).")
                await self._join_workspace_locked(existing)
                return self._member_handle(existing)
            if not self._serial:
                raise RuntimeError("Cihaz bağlı değil.")
            from ...device.deep_navigator import find_task_id_for_package
            task_id = await find_task_id_for_package(self._adb, package, display_id="0", serial=self._serial)
            if not task_id:
                raise RuntimeError(f"{package} telefonda çalışmıyor; önce telefonda açın.")
            window_id = uuid.uuid4().hex[:12]
            ws_url, stream_w, stream_h, bounds = await self._eco_workspace.attach_existing_task(package, window_id, task_id)
            return self._register_eco_member(window_id, package, ws_url, stream_w, stream_h, bounds)

    async def popout_window_to_desktop(self, window_id: str) -> WindowHandle:
        """Eco Workspace üyesini bağımsız pencereye tomurcuklar."""
        async with self._lock:
            session = await self._teleporter.popout_to_desktop(window_id)
            return session.handle()

    async def dock_window_to_workspace(self, window_id: str, bounds: tuple[int, int, int, int] | None = None) -> None:
        """Bağımsız pencereyi Eco Workspace'e geri gönderir (dock)."""
        async with self._lock:
            await self._revive_workspace_locked()
            await self._teleporter.dock_to_workspace(window_id, bounds)

    def _sync_task_state(self, window_id: str) -> None:
        """Görevin GÜNCEL bounds/ölçek/yoğunluğunu pencere oturumunun durumuna yansıtır: `GET /api/windows`
        (Sub-PiP'in başlangıç kaynağı) bayat yoğunluk göstermesin."""
        session = self._sessions.get(window_id)
        task = self._eco_workspace.get_task(window_id)
        if not session or not task:
            return
        session.state.task_bounds = list(task.bounds)
        session.state.render_scale = list(task.render_scale)
        session.state.task_density = task.density
        session.state.task_density_mode = task.density_mode

    async def resize_workspace_task(
        self, window_id: str, bounds: tuple[int, int, int, int], density: int | None = None,
        density_mode: str | None = None,
    ) -> tuple[int, int, int, int] | None:
        """The bounds Android settled on, so the caller (a DeX crop window / PiP that sized itself to the task) can fit
        to what was really granted instead of waiting for the event. None: nothing was applied — a newer request for
        the same task overtook this one at the gate, or the task is parked / unknown."""
        async with self._resize_gate(f"task:{window_id}").slot() as go:
            if not go:
                return None
            async with self._lock:
                effective = await self._eco_workspace.resize_task(
                    window_id, bounds, density=density, density_mode=density_mode,
                )
                self._sync_task_state(window_id)
            return effective

    async def verify_workspace_task(self, window_id: str, *, bring_to_front_if_healthy: bool = False) -> MemberCheck:
        """The real task is checked against the ledger and put back if the OS collapsed it
        (EcoWorkspaceManager.verify_member). A short-lived hold on the global lock like every display change; a healthy
        task costs one daemon read — plus one cheap front-reorder when ``bring_to_front_if_healthy`` (an explicit user
        press: the API endpoint). The automatic arrival re-check (`_arrival_guard`) leaves it False — it must never raise
        a just-arrived task back over whatever the user opened on top of it since."""
        async with self._lock:
            check = await self._eco_workspace.verify_member(window_id, bring_to_front_if_healthy=bring_to_front_if_healthy)
            if check.status == "healed":
                self._sync_task_state(window_id)
            return check

    # Seconds after a task joined the Workspace at which it is checked once more. Android finishes a move/transition ASYNCHRONOUSLY and
    # may undo it afterwards (a task that came from the phone or from its own window re-asserting FULLSCREEN, an OEM collapsing the
    # new freeform window): field report 2026-10-24 — the frame stood in the right place but the app filled the whole display until
    # the user pressed it once (which runs this same check). Empty tuple = no automatic check.
    WORKSPACE_ARRIVAL_CHECKS_S: tuple[float, ...] = (1.5, 4.0)

    def _guard_workspace_arrival(self, window_id: str) -> None:
        """A task has just joined the Workspace: put it right without waiting for the user to press it."""
        if not self.WORKSPACE_ARRIVAL_CHECKS_S:
            return
        spawn_background(self._arrival_guard(window_id), name=f"ws-arrival-{window_id}")

    async def _arrival_guard(self, window_id: str) -> None:
        waited = 0.0
        for at in self.WORKSPACE_ARRIVAL_CHECKS_S:
            await asyncio.sleep(max(0.0, at - waited))
            waited = at
            task = self._eco_workspace.get_task(window_id)
            if task is None or task.parked:
                return                                       # closed, popped out or sent to the phone meanwhile: not ours any more
            try:
                check = await self.verify_workspace_task(window_id)
            except Exception as exc:  # noqa: BLE001 — a background check must never surface as an error
                window_logger(__name__, window_id).debug("[WS-GUARD] varış denetimi yapılamadı: %s", exc)
                return
            if check.status == "healed":
                window_logger(__name__, window_id).info("🩹 [WS-GUARD] varış sonrası düzeltildi (%s)", check.reason)

    async def set_workspace_task_density(self, window_id: str, density: int, mode: str = "manual") -> bool:
        """Eco Workspace içindeki bir görevin (task) densityDpi Configuration override'ını ayarlar.

        Freeform görevler tek bir paylaşımlı Virtual Display üzerinde yaşar. Boyut ve DPI değişimleri
        Android WCT (setDensityDpi) ve ConfigurationChanged üzerinden in-place (süreci öldürmeden)
        uygulanır; bağımsız VD'ler için yazılmış yıkıcı DensityReconciler döngüsü (restart_task_activity)
        burada çalıştırılmaz."""
        async with self._lock:
            ok = await self._eco_workspace.set_task_density(window_id, density, mode=mode)
            if ok:
                self._sync_task_state(window_id)
            return ok

    async def close_workspace_task(self, window_id: str) -> None:
        await self.close_window(window_id)  # _close_window_locked already branches on workspace_id
