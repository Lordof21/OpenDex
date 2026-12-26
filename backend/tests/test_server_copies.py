"""Two scrcpy servers started one shortly after the other. A server deletes its own jar a moment after it has started (scrcpy's
CleanUp.unlinkSelf, in a JVM of its own); with one shared file name the first one deleted the copy the second had just been given."""
import asyncio
import re

from app.apps.app_registry import AppRegistry
from app.config import Settings
from app.windows.scrcpy_launcher import ScrcpyServer

CLEANUP_S = 0.05        # how long the clean-up process takes to come up and delete the file


class _Process:
    def __init__(self, alive):
        self.returncode = None if alive else 1
        self.stdout = asyncio.StreamReader()
        if not alive:
            self.stdout.feed_data(b"Aborted\n")
            self.stdout.feed_eof()

    def terminate(self):
        self.returncode = -15

    kill = terminate

    async def wait(self):
        while self.returncode is None:
            await asyncio.sleep(0.01)
        return self.returncode


class _Phone:
    """adb push, the shell, and the files under /data/local/tmp."""

    def __init__(self):
        self.files: set[str] = set()

    async def push(self, local, remote, serial=None):
        self.files.add(remote)

    def _start(self, command):
        jar = re.search(r"CLASSPATH=(\S+)", command).group(1)
        alive = jar in self.files
        if alive:
            asyncio.get_running_loop().call_later(CLEANUP_S, self.files.discard, jar)
        return alive

    async def spawn_shell(self, command, serial=None):
        return _Process(self._start(command))

    async def shell(self, command, serial=None, timeout_s=20.0):
        if command.startswith("rm -f "):
            self.files.discard(command.split()[-1])
            return ""
        return " - Chrome   [com.android.chrome]\n" if self._start(command) else "Aborted\n"

    async def forward(self, *a, **k): ...
    async def forward_remove(self, *a, **k): ...


async def test_a_window_opened_right_after_another_one_gets_its_server():
    phone, settings = _Phone(), Settings()
    first, second = ScrcpyServer(phone, settings, "SER"), ScrcpyServer(phone, settings, "SER")
    await first.push_server()
    await first.spawn(new_display="800x600")
    await second.push_server()                        # its copy is on the phone …
    await asyncio.sleep(CLEANUP_S * 2)                # … when the first one's clean-up runs
    await second.spawn(new_display="800x600")
    assert first.is_alive and second.is_alive
    await first.stop()
    await second.stop()


async def test_reading_the_app_list_does_not_take_a_windows_server_away():
    phone, settings = _Phone(), Settings()
    window = ScrcpyServer(phone, settings, "SER")
    apps = asyncio.create_task(AppRegistry(phone, settings)._list_via_scrcpy("SER"))
    await asyncio.sleep(0)
    await window.push_server()
    assert [a.package for a in await apps] == ["com.android.chrome"]
    await asyncio.sleep(CLEANUP_S * 2)
    await window.spawn(new_display="800x600")
    assert window.is_alive
    await window.stop()


async def test_a_server_that_never_ran_leaves_no_file_behind():
    phone = _Phone()
    server = ScrcpyServer(phone, Settings(), "SER")
    await server.push_server()
    await server.stop()                               # the forward failed, the window was closed at once …
    assert phone.files == set()
