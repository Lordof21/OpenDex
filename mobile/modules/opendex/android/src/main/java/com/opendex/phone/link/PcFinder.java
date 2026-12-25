package com.opendex.phone.link;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Handler;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.opendex.phone.link.PairStore.Pair;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** The networks around this phone: tells when they change, says why a PC may not answer, and wakes one that sleeps. */
final class PcFinder {
    private static final String TAG = "OpenDeXFinder";
    private static final int WAKE_PORT = 9;
    private static final int WAKE_TIMES = 3;   // nothing answers a wake-up packet, and any of them may get lost

    private final ConnectivityManager networks;
    private final Handler link;
    private final Runnable changed;
    @Nullable private Watch watch;

    /** {@code changed} runs on the link thread, like every method here except {@link #wake} and {@link #diagnose}. */
    PcFinder(Context app, Handler link, Runnable changed) {
        networks = app.getSystemService(ConnectivityManager.class);
        this.link = link;
        this.changed = changed;
    }

    /** Listening costs battery, so it lasts only as long as the PC is being looked for. */
    void watch(boolean on) {
        if (on == (watch != null)) return;
        if (on) {
            watch = new Watch(networks.getActiveNetwork());
            networks.registerDefaultNetworkCallback(watch, link);
        } else {
            networks.unregisterNetworkCallback(watch);
            watch = null;
        }
    }

    /** Android first tells which network there is; only another one is news. */
    private final class Watch extends ConnectivityManager.NetworkCallback {
        @Nullable private Network known;

        Watch(@Nullable Network known) {
            this.known = known;
        }

        @Override
        public void onAvailable(@NonNull Network network) {
            if (network.equals(known)) return;
            known = network;
            if (watch == this) changed.run();
        }

        @Override
        public void onLost(@NonNull Network network) {
            known = null;
        }
    }

    /** See {@link Nearby#diagnose}. */
    String diagnose(@Nullable String farewell, Pair pair) {
        return Nearby.diagnose(farewell, localNetworks(), pair.addrs());
    }

    /**
     * Wi-Fi, Ethernet and this phone's own hotspot, which is not Android's "active network". What they have in common
     * is a broadcast address; mobile data and VPNs have none.
     */
    private static List<Nearby.Net> localNetworks() {
        List<Nearby.Net> found = new ArrayList<>();
        try {
            for (NetworkInterface one : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!one.isUp() || one.isLoopback()) continue;
                for (InterfaceAddress address : one.getInterfaceAddresses()) {
                    if (address.getBroadcast() == null || !(address.getAddress() instanceof Inet4Address own)) continue;
                    found.add(new Nearby.Net(own.getAddress(), address.getNetworkPrefixLength()));
                }
            }
        } catch (SocketException noList) {
            Log.w(TAG, "the networks cannot be listed");
        }
        return found;
    }

    /**
     * Asks the PC's network cards to switch it on. Waits for the network, not for the PC.
     *
     * @throws IOException when not a single packet could be sent
     */
    static void wake(Pair pair) throws IOException {
        Set<InetAddress> targets = new LinkedHashSet<>();
        targets.add(InetAddress.getByAddress(new byte[] {-1, -1, -1, -1}));
        for (String known : List.of(pair.broadcast(), pair.addrs().isEmpty() ? "" : pair.addrs().get(0))) {
            byte[] address = Nearby.ipv4(known);
            if (address != null) targets.add(InetAddress.getByAddress(address));
        }
        IOException failure = new IOException("no_network");
        boolean sent = false;
        try (DatagramSocket socket = new DatagramSocket()) {
            socket.setBroadcast(true);
            for (String mac : pair.macs()) {
                byte[] packet = Nearby.wakePacket(mac);
                if (packet == null) continue;
                for (InetAddress target : targets) {
                    for (int i = 0; i < WAKE_TIMES; i++) {
                        try {
                            socket.send(new DatagramPacket(packet, packet.length, target, WAKE_PORT));
                            sent = true;
                        } catch (IOException unreachable) {   // one target is enough
                            failure.addSuppressed(unreachable);
                        }
                    }
                }
            }
        }
        if (!sent) throw failure;
    }
}
