"""Which of a PC's addresses a phone is told, and which card can wake it."""
from __future__ import annotations

import asyncio
from ipaddress import IPv4Interface
from unittest.mock import AsyncMock, Mock

import pytest

from opendex_remote import announce
from opendex_remote.announce import Card, Neighbourhood, Network, describe

CABLE = Card("d8:43:ae:00:00:01", IPv4Interface("192.168.1.20/24"), True)
WIFI = Card("d8:43:ae:00:00:02", IPv4Interface("192.168.1.30/24"), False)


def test_the_way_to_the_internet_comes_first() -> None:
    assert describe([CABLE, WIFI], "192.168.1.30") == Network(
        ("192.168.1.30", "192.168.1.20"), (CABLE.mac,), "192.168.1.255", False
    )
    assert describe([WIFI, CABLE], "192.168.1.20").wired


def test_virtual_cards_and_vpns_are_left_out() -> None:
    hyper_v = Card("00:15:5d:01:02:03", IPv4Interface("172.20.0.1/20"), True)
    vpn = Card("", IPv4Interface("10.8.0.2/24"), False)
    assert describe([hyper_v, vpn], "10.8.0.2") == Network()


def test_a_card_with_two_addresses_wakes_once() -> None:
    second = CABLE._replace(address=IPv4Interface("10.0.0.5/8"))
    assert describe([CABLE, second], "").macs == (CABLE.mac,)


async def test_a_new_address_is_announced(monkeypatch: pytest.MonkeyPatch) -> None:
    here = Network(("192.168.1.20",))
    monkeypatch.setattr(announce, "look", lambda: here)
    monkeypatch.setattr(announce, "SETTLE_S", 0.01)
    opened = Mock(side_effect=lambda **_: AsyncMock())
    monkeypatch.setattr(announce, "AsyncZeroconf", opened)
    changed = asyncio.Event()
    around = Neighbourhood(changed.set)
    await around.start()
    assert not opened.called                   # nothing is announced before there is a line
    await around.announce("ab" * 32, 28120)
    first = around._zeroconf
    here = Network(("10.0.0.7",))
    for _ in range(3):                         # Windows tells every small step
        around._settle()
    await asyncio.wait_for(changed.wait(), 2)
    assert opened.call_count == 2 and first is not None
    first.async_close.assert_awaited_once()    # type: ignore[attr-defined]
    told = around._zeroconf.async_register_service.await_args.args[0]    # type: ignore[union-attr]
    assert told.parsed_addresses() == ["10.0.0.7"] and told.port == 28120
    assert told.name == "abababababababab._opendex-phone._udp.local."
    await around.stop()
    assert around._zeroconf is None


def test_this_computer_can_be_described() -> None:
    assert isinstance(announce.look(), Network)
