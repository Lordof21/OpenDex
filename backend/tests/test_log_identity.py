"""A log that is pasted into a public bug report names neither the user nor the phone (issue #2 came with a whole log)."""
import logging

import pytest

from app import logging_config
from app.device.device_manager import DeviceManager

SERIAL, OTHER = "R5CT80ABCDE", "adb-29181FDH2000QX-aB3dEf._adb-tls-connect._tcp"


@pytest.fixture
def log(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENDEX_LOG_DIR", str(tmp_path))
    before = list(logging.getLogger().handlers)
    logging_config.setup("INFO")
    DeviceManager.parse_devices_output(f"List of devices attached\n{SERIAL}\tdevice model:SM_G990B\n{OTHER}\tdevice\n")

    def write(message, *args, **kwargs):
        logging.getLogger("app.device.adb").warning(message, *args, **kwargs)
        return "\n".join(logging_config.tail_log(50))

    yield write
    root = logging.getLogger()
    for handler in list(root.handlers):
        root.removeHandler(handler)
        handler.close()
    for handler in before:
        root.addHandler(handler)


def test_the_phones_serial_is_replaced_and_two_phones_stay_apart(log):
    text = log("daemon for serial=%s, then %s", SERIAL, OTHER)
    assert SERIAL not in text and "29181FDH2000QX" not in text
    names = [w for w in text.replace(",", " ").replace("=", " ").split() if "telefon-" in w]
    assert len(set(names)) == 2


def test_a_traceback_does_not_carry_the_account_name(log):
    try:
        raise FileNotFoundError(r"C:\Users\Ayse Yilmaz\AppData\Local\OpenDeX\vendor\adb.exe")
    except FileNotFoundError:
        text = log("adb not found", exc_info=True)
    assert "Ayse" not in text and "Yilmaz" not in text
    assert r"AppData\Local\OpenDeX\vendor\adb.exe" in text                # where it is stays: that is what debugging needs


@pytest.mark.parametrize("secret", ["9774d56d682e549c", "a4:50:46:0b:cc:12", "85.105.12.7", "/home/ayse/x", '{"p": "C:\\\\\\\\Users\\\\\\\\ayse\\\\\\\\x"}'])
def test_other_things_that_name_somebody(log, secret):
    assert secret not in log("saw %s", secret)


@pytest.mark.parametrize("fact", ["192.168.1.37:5555", "127.0.0.1:8710", "3f2a9c1b7d4e", "com.android.chrome", "Chrome/143.0.0.0", "0.9.6.0",
                                  r"C:\Users\Public\x", "1600x968", "d41d8cd98f00b204e9800998ecf8427e"])
def test_what_debugging_needs_stays(log, fact):
    assert fact in log("saw %s", fact)
