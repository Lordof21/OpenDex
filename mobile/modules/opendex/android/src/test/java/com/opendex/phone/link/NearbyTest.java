package com.opendex.phone.link;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.opendex.phone.link.Nearby.Net;
import java.util.List;
import org.junit.Test;

public class NearbyTest {
    private static final Net HOME = new Net(new byte[] {(byte) 192, (byte) 168, 1, 20}, 24);
    private static final Net HOTSPOT = new Net(new byte[] {10, 0, 0, 1}, 8);
    private static final List<String> PC = List.of("192.168.1.5:28120", "desk.local");

    @Test
    public void thePcsOwnWordComesFirst() {
        assertEquals("pc_asleep", Nearby.diagnose("pc_asleep", List.of(), true, PC));
    }

    @Test
    public void whyNobodyAnswered() {
        assertEquals("no_network", Nearby.diagnose(null, List.of(), true, PC));
        assertEquals("other_network", Nearby.diagnose(null, List.of(HOTSPOT), false, PC));
        assertEquals("no_answer", Nearby.diagnose(null, List.of(HOTSPOT, HOME), false, PC));
        assertEquals("it is heard, but not reached", "firewall", Nearby.diagnose(null, List.of(HOME), true, PC));
        assertEquals("a PC that never told its address", "no_answer",
            Nearby.diagnose(null, List.of(HOME), false, List.of()));
    }

    @Test
    public void networksOfEverySize() {
        assertTrue(Nearby.same(HOME, new byte[] {(byte) 192, (byte) 168, 1, (byte) 255}));
        assertFalse(Nearby.same(HOME, new byte[] {(byte) 192, (byte) 168, 2, 20}));
        assertTrue(Nearby.same(HOTSPOT, new byte[] {10, (byte) 200, 7, 9}));
        assertTrue(Nearby.same(new Net(new byte[] {1, 2, 3, 4}, 0), new byte[] {9, 9, 9, 9}));
        assertFalse(Nearby.same(new Net(new byte[] {1, 2, 3, 4}, 32), new byte[] {1, 2, 3, 5}));
    }

    @Test
    public void onlyNumbersAreAddresses() {
        assertArrayEquals(new byte[] {(byte) 192, (byte) 168, 1, 5}, Nearby.ipv4("192.168.1.5:28120"));
        for (String other : new String[] {"desk.local", "1.2.3", "1.2.3.256", "fe80::1", "", "1.2.3.4/24"}) {
            assertNull(other, Nearby.ipv4(other));
        }
    }

    @Test
    public void theWakePacket() {
        byte[] packet = Nearby.wakePacket("0a:1b:2c:3d:4e:ff");
        assertEquals(102, packet.length);
        assertEquals(-1, packet[5]);
        for (int at = 6; at < 102; at += 6) assertEquals(0x0a, packet[at]);
        assertEquals(-1, packet[101]);
        assertNull(Nearby.wakePacket("0a-1b-2c-3d-4e-ff"));
    }
}
