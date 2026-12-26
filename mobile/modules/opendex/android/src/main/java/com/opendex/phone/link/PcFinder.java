package com.opendex.phone.link;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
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
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The networks around this phone: tells when they change, finds the PCs that announce themselves there, says why one
 * may not answer, and wakes one that sleeps.
 */
final class PcFinder {
    private static final String TAG = "OpenDeXFinder";
    private static final int MOST = 8;         // more addresses than a PC has network cards
    private static final int WAKE_PORT = 9;
    private static final int WAKE_TIMES = 3;   // nothing answers a wake-up packet, and any of them may get lost

    private final ConnectivityManager networks;
    private final Handler link;
    private final NsdManager announcements;
    private final Runnable changed;
    private final Runnable heard;
    /** By the name of the announcement; read by the threads that try the lines. */
    private final Map<String, String> addresses = new ConcurrentHashMap<>();
    @Nullable private Watch watch;
    @Nullable private Ear ear;

    /**
     * {@code changed}: another network. {@code heard}: a PC that was not there before. Both run on the link thread,
     * like every method here except {@link #wake}, {@link #addressesOf} and {@link #diagnose}.
     */
    PcFinder(Context app, Handler link, Runnable changed, Runnable heard) {
        networks = app.getSystemService(ConnectivityManager.class);
        announcements = app.getSystemService(NsdManager.class);
        this.link = link;
        this.changed = changed;
        this.heard = heard;
    }

    /** Both cost battery, so they last only as long as somebody needs them. */
    void watch(boolean changes, boolean pcs) {
        watchNetworks(changes);
        if (pcs == (ear != null)) return;
        if (pcs) {
            ear = new Ear();
            announcements.discoverServices(Wire.SERVICE, NsdManager.PROTOCOL_DNS_SD, ear);
        } else {
            announcements.stopServiceDiscovery(ear);
            ear = null;
            addresses.clear();
        }
    }

    private void watchNetworks(boolean on) {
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

    /** Android calls it on threads of its own. */
    private final class Ear implements NsdManager.DiscoveryListener {
        @Override
        @SuppressWarnings("deprecation")   // its successor needs Android 14
        public void onServiceFound(NsdServiceInfo pc) {
            // One at a time before Android 14; whoever comes second still has the addresses that the phone was told.
            announcements.resolveService(pc, new Answer(this));
        }

        @Override
        public void onServiceLost(NsdServiceInfo pc) {
            link.post(() -> addresses.remove(pc.getServiceName()));
        }

        @Override
        public void onStartDiscoveryFailed(String service, int error) {
            Log.w(TAG, "announcements cannot be heard: " + error);
            link.post(() -> {
                if (ear == this) ear = null;   // it never started, and must not be stopped
            });
        }

        @Override
        public void onStopDiscoveryFailed(String service, int error) {
            Log.w(TAG, "announcements are still heard: " + error);
        }

        @Override
        public void onDiscoveryStarted(String service) {}

        @Override
        public void onDiscoveryStopped(String service) {}
    }

    private final class Answer implements NsdManager.ResolveListener {
        private final Ear asked;

        Answer(Ear asked) {
            this.asked = asked;
        }

        @Override
        @SuppressWarnings("deprecation")   // its successor needs Android 14
        public void onServiceResolved(NsdServiceInfo pc) {
            if (!(pc.getHost() instanceof Inet4Address host)) return;
            String address = host.getHostAddress() + ":" + pc.getPort();
            link.post(() -> {
                if (ear == asked && !address.equals(addresses.put(pc.getServiceName(), address))) heard.run();
            });
        }

        @Override
        public void onResolveFailed(NsdServiceInfo pc, int error) {
            Log.i(TAG, "an announcement without an address: " + error);
        }
    }

    /** Where the PC says it is now, then where it was. */
    List<String> addressesOf(Pair pair) {
        Set<String> all = new LinkedHashSet<>();
        String now = addresses.get(pair.announcedAs());
        if (now != null) all.add(now);
        all.addAll(pair.addrs());
        return all.stream().limit(MOST).toList();
    }

    /** Whether there is a network that a PC could be in, too. */
    boolean isLocal() {
        return !localNetworks().isEmpty();
    }

    /** See {@link Nearby#diagnose}. */
    String diagnose(@Nullable String farewell, String announcedAs, List<String> addrs) {
        return Nearby.diagnose(farewell, localNetworks(), addresses.containsKey(announcedAs), addrs);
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
