package com.opendex.phone.link;

import androidx.annotation.Nullable;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** What this phone's networks and a PC's known addresses say about each other. Numbers only: nothing here waits. */
final class Nearby {
    /** The phone's own IPv4 address in one network, and how many bits of it name the network. */
    record Net(byte[] address, int prefix) {}

    private static final Pattern IPV4 = Pattern.compile("(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})(?::\\d+)?");
    private static final Pattern MAC = Pattern.compile("[0-9a-f]{2}(?::[0-9a-f]{2}){5}");

    private Nearby() {}

    /**
     * Why nobody answered. {@code farewell} is what the PC itself said when it left, if it has not been back since.
     * {@code announced}: it can be heard in this very network, so something on it keeps the phone out.
     */
    static String diagnose(
            @Nullable String farewell, List<Net> nets, boolean announced, List<String> pcAddresses) {
        if (farewell != null) return farewell;
        if (nets.isEmpty()) return "no_network";
        if (announced) return "firewall";
        boolean known = false;
        for (String text : pcAddresses) {
            byte[] pc = ipv4(text);
            if (pc == null) continue;
            known = true;
            for (Net net : nets) {
                if (same(net, pc)) return "no_answer";
            }
        }
        return known ? "other_network" : "no_answer";
    }

    static boolean same(Net net, byte[] other) {
        int mask = net.prefix() == 0 ? 0 : -1 << 32 - net.prefix();
        return (number(net.address()) & mask) == (number(other) & mask);
    }

    /** {@code 192.168.1.5} or {@code 192.168.1.5:28120}; null for anything else. A name is never looked up. */
    @Nullable
    static byte[] ipv4(String text) {
        Matcher parts = IPV4.matcher(text);
        if (!parts.matches()) return null;
        byte[] address = new byte[4];
        for (int i = 0; i < 4; i++) {
            int part = Integer.parseInt(parts.group(i + 1));
            if (part > 255) return null;
            address[i] = (byte) part;
        }
        return address;
    }

    /** The packet that a sleeping network card waits for: six times FF, then its address sixteen times. */
    @Nullable
    static byte[] wakePacket(String mac) {
        if (!MAC.matcher(mac).matches()) return null;
        byte[] packet = new byte[17 * 6];
        Arrays.fill(packet, 0, 6, (byte) 0xFF);
        for (int at = 6; at < packet.length; at++) {
            int digits = at % 6 * 3;
            packet[at] = (byte) Integer.parseInt(mac, digits, digits + 2, 16);
        }
        return packet;
    }

    private static int number(byte[] address) {
        return (address[0] & 255) << 24 | (address[1] & 255) << 16 | (address[2] & 255) << 8 | address[3] & 255;
    }
}
