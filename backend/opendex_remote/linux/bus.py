"""D-Bus, by which a Linux desktop says and does most things, on a thread of its own: an answer may
take a while, and neither the pointer nor the phones may wait for it."""
from __future__ import annotations

import asyncio
import logging
import os
import threading
from collections.abc import Callable, Coroutine
from typing import Any

log = logging.getLogger(__name__)

SESSION, SYSTEM = "session", "system"
ANSWER_S = 2.0
OURS = "org.freedesktop.DBus"

Heard = Callable[[list[Any]], None]


class BusError(OSError):
    """Nobody answers there, or not in time, or with a refusal."""


def plain(value: Any) -> Any:
    """Without the wrapping that says of which type a value is."""
    if hasattr(value, "signature") and hasattr(value, "value"):
        return plain(value.value)
    if isinstance(value, dict):
        return {name: plain(one) for name, one in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(one) for one in value]
    return value


class Bus:
    def __init__(self) -> None:
        self.loop = asyncio.new_event_loop()
        self._lines: dict[str, Any] = {}
        self._opening: dict[str, asyncio.Lock] = {SESSION: asyncio.Lock(), SYSTEM: asyncio.Lock()}
        self._heard: list[tuple[str, str, str, Heard]] = []     # line, interface, member
        self._work: set[asyncio.Task[Any]] = set()
        threading.Thread(target=self.loop.run_forever, name="bus", daemon=True).start()

    # --- from any thread ---

    def spawn(self, work: Coroutine[Any, Any, Any]) -> None:
        """Lets the bus' thread do it. A failure is only written down."""
        def go() -> None:
            task = self.loop.create_task(work)
            self._work.add(task)
            task.add_done_callback(self._done)

        self.loop.call_soon_threadsafe(go)

    def _done(self, task: asyncio.Task[Any]) -> None:
        self._work.discard(task)
        if not task.cancelled() and (error := task.exception()) is not None:
            log.info("the bus: %s", error)

    def ask(self, *call: Any, **more: Any) -> list[Any]:
        """As `call`, for a thread that may wait. Never from the bus' own."""
        return asyncio.run_coroutine_threadsafe(self.call(*call, **more), self.loop).result(
            2 * ANSWER_S)

    # --- on the bus' thread ---

    async def line(self, name: str) -> Any:
        async with self._opening[name]:
            line = self._lines.get(name)
            if line is None or not line.connected:
                from dbus_fast import BusType
                from dbus_fast.aio import MessageBus

                kind = BusType.SYSTEM if name == SYSTEM else BusType.SESSION
                line = await MessageBus(bus_type=kind, negotiate_unix_fd=True).connect()
                line.add_message_handler(lambda message: self._on_message(name, message))
                self._lines[name] = line
            return line

    async def call(
        self, name: str, to: str, path: str, interface: str, member: str, signature: str = "",
        *body: Any, within: float = ANSWER_S,
    ) -> list[Any]:
        """The answer's values. Raises BusError."""
        reply = await self.reply(name, to, path, interface, member, signature, *body, within=within)
        return [plain(value) for value in reply.body]

    async def reply(
        self, name: str, to: str, path: str, interface: str, member: str, signature: str = "",
        *body: Any, within: float = ANSWER_S,
    ) -> Any:
        from dbus_fast import Message, MessageType

        try:
            async with asyncio.timeout(within):
                line = await self.line(name)
                reply = await line.call(Message(
                    destination=to, path=path, interface=interface, member=member,
                    signature=signature, body=list(body)))
        except (TimeoutError, OSError, EOFError) as error:
            raise BusError(f"{member}: {type(error).__name__}") from None
        except Exception as error:               # the library's own, of which there are many
            raise BusError(f"{member}: {error}") from None
        if reply is None or reply.message_type is MessageType.ERROR:
            raise BusError(f"{member}: {reply.error_name if reply else 'no answer'}")
        return reply

    def tell(self, line: Any, to: str, path: str, interface: str, member: str, signature: str,
             *body: Any) -> None:
        """Without waiting for an answer: sixty movements a second need none."""
        from dbus_fast import Message, MessageFlag

        line.send(Message(
            destination=to, path=path, interface=interface, member=member, signature=signature,
            body=list(body), flags=MessageFlag.NO_REPLY_EXPECTED))

    async def get(self, name: str, to: str, path: str, interface: str, prop: str) -> Any:
        return (await self.call(name, to, path, f"{OURS}.Properties", "Get", "ss", interface, prop))[0]

    async def get_all(self, name: str, to: str, path: str, interface: str) -> dict[str, Any]:
        found = await self.call(name, to, path, f"{OURS}.Properties", "GetAll", "s", interface)
        return dict(found[0])

    async def listen(self, name: str, interface: str, member: str, heard: Heard, path: str = "") -> None:
        """`heard` gets the values of every such signal, on this thread."""
        rule = f"type='signal',interface='{interface}',member='{member}'"
        self._heard.append((name, interface, member, heard))
        await self.call(name, OURS, "/org/freedesktop/DBus", OURS, "AddMatch", "s",
                        f"{rule},path='{path}'" if path else rule)

    def _on_message(self, name: str, message: Any) -> None:
        from dbus_fast import MessageType

        if message.message_type is not MessageType.SIGNAL:
            return
        for line, interface, member, heard in self._heard:
            if (line, interface, member) == (name, message.interface, message.member):
                try:
                    heard([message.path, *(plain(value) for value in message.body)])
                except Exception:
                    log.exception("a signal of the bus")


class Login:
    """logind: whether the session is locked, the lock itself, and sleep. What it answered last is
    kept, and changes come by themselves."""

    _TO, _AT = "org.freedesktop.login1", "/org/freedesktop/login1"
    _MANAGER, _SESSION = f"{_TO}.Manager", f"{_TO}.Session"

    def __init__(self, bus: Bus) -> None:
        self._bus = bus
        self.is_locked = False
        self.can_sleep = False
        self._path = f"{self._AT}/session/auto"
        self._hold: int | None = None            # while it is open, sleep waits a moment for us
        self.on_sleep: Callable[[], Coroutine[Any, Any, None]] | None = None
        self.on_wake: Callable[[], None] | None = None

    async def begin(self) -> None:
        bus = self._bus
        number = await bus.get(SYSTEM, self._TO, self._path, self._SESSION, "Id")
        self._path = str((await bus.call(
            SYSTEM, self._TO, self._AT, self._MANAGER, "GetSession", "s", number))[0])
        await bus.listen(SYSTEM, f"{OURS}.Properties", "PropertiesChanged", self._changed, self._path)
        await bus.listen(SYSTEM, self._MANAGER, "PrepareForSleep", self._sleeps, self._AT)
        self.is_locked = bool(await bus.get(SYSTEM, self._TO, self._path, self._SESSION, "LockedHint"))
        self.can_sleep = (await bus.call(
            SYSTEM, self._TO, self._AT, self._MANAGER, "CanSuspend"))[0] == "yes"
        await self._wait_for_me()

    def lock(self) -> bool:
        return self._did(self._path, self._SESSION, "Lock")

    def sleep(self) -> bool:
        ask_nobody = False
        return self._did(self._AT, self._MANAGER, "Suspend", "b", ask_nobody)

    def _did(self, path: str, interface: str, member: str, *arguments: Any) -> bool:
        try:
            self._bus.ask(SYSTEM, self._TO, path, interface, member, *arguments)
        except (BusError, TimeoutError) as error:
            log.warning("%s", error)
            return False
        return True

    def _changed(self, said: list[Any]) -> None:
        _path, interface, values = said[:3]
        if interface == self._SESSION and "LockedHint" in values:
            self.is_locked = bool(values["LockedHint"])

    def _sleeps(self, said: list[Any]) -> None:
        if said[1]:
            self._bus.spawn(self._fall_asleep())
        else:
            if self.on_wake is not None:
                self.on_wake()
            self._bus.spawn(self._wait_for_me())

    async def _fall_asleep(self) -> None:
        try:
            if self.on_sleep is not None:
                await self.on_sleep()
        finally:
            hold, self._hold = self._hold, None
            if hold is not None:
                os.close(hold)

    async def _wait_for_me(self) -> None:
        if self._hold is None:
            reply = await self._bus.reply(
                SYSTEM, self._TO, self._AT, self._MANAGER, "Inhibit", "ssss", "sleep", "OpenDeX",
                "The phone is told", "delay")
            self._hold = reply.unix_fds[reply.body[0]]
