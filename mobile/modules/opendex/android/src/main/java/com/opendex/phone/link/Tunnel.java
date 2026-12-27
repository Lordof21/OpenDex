package com.opendex.phone.link;

import android.os.SystemClock;
import android.util.Log;
import com.opendex.phone.link.LinkCore.Way;
import com.opendex.phone.link.Wire.Frame;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Consumer;

/**
 * Carries the PC's adb to this phone's own adbd over the encrypted line. One connection always waits at the PC; when
 * adb comes, that one is used and the next one takes its place. Knows only bytes: adbd asks for adb's key as ever.
 */
final class Tunnel extends Thread {
    private static final String TAG = "OpenDeXTunnel";
    private static final int REACH_MS = 3_000;
    private static final int LOCAL_MS = 2_000;
    private static final long[] PAUSES_MS = {300, 1_000, 2_000, 5_000};
    /** Without the PC for so long: nobody there wants it any more, or the phone has left the house. */
    private static final long GIVE_UP_MS = 180_000;
    /** A call that was on its way while the line came to stand does not mean that line. */
    private static final long FRESH_MS = 4_000;
    /** The PC is there and says that OpenDeX is not: a restart takes less than this. */
    private static final long CUT_MS = 10_000;

    private final LinkCore core;
    private final Consumer<Boolean> over;
    private final int adbPort;
    private final List<String> told;
    private volatile boolean ended;
    private volatile Line waiting;
    private volatile Line.Streams atPc;        // the connection that waits there, once it has been greeted
    private volatile long greeted;             // since when it does
    private volatile String pc = "";           // the wireless identity of the one it leads to
    private long beats;
    private final Set<Line> used = java.util.concurrent.ConcurrentHashMap.newKeySet();

    /** {@code told}: where the PC says it is. {@code over} is called once, on this thread, when it gives up by itself; true: OpenDeX is closed. */
    Tunnel(LinkCore core, int adbPort, List<String> told, Consumer<Boolean> over) {
        super("opendex-tunnel");
        this.core = core;
        this.adbPort = adbPort;
        this.told = told;
        this.over = over;
    }

    boolean leadsTo(int port, List<String> addrs) {
        return !ended && isAlive() && adbPort == port && told.equals(addrs);
    }

    boolean leadsToOne(Set<String> endpoints) {
        return endpoints.contains(pc);
    }

    void end() {
        ended = true;
        interrupt();
        Line line = waiting;
        if (line != null) line.close();
        used.forEach(Line::close);
    }

    /** A PC that went without a farewell is otherwise noticed only when QUIC gives up, after half a minute. */
    void missed() {
        Line line = waiting;
        if (line == null || atPc == null || SystemClock.elapsedRealtime() - greeted < FRESH_MS) return;
        Log.i(TAG, "the PC misses this phone");
        line.close();
    }

    @Override
    public void run() {
        Way way = null;
        Thread beating = new Thread(this::beat, "opendex-adb-beat");
        beating.start();
        int failures = 0;
        long missed = 0;                       // since when; a line that has stood for hours has not been missed yet when it breaks
        long cut = 0;
        boolean isOff = false;
        try {
            while (!ended && (missed == 0 || SystemClock.elapsedRealtime() - missed < GIVE_UP_MS || !used.isEmpty())) {
                try {
                    if (way == null) way = core.ownWay();
                    if (way == null) break;
                    pc = way.endpoint();
                    serveOne(way);
                    failures = 0;
                    cut = 0;
                    missed = 0;
                } catch (IOException problem) {
                    if (ended) break;
                    if (missed == 0) missed = SystemClock.elapsedRealtime();
                    String code = problem instanceof Wire.Problem said ? said.code : "";
                    isOff = code.equals("opendex_off");
                    if (isOff) break;
                    boolean isCut = code.equals("cut");
                    if (!isCut) cut = 0;
                    else if (cut == 0) cut = SystemClock.elapsedRealtime();
                    else if (SystemClock.elapsedRealtime() - cut > CUT_MS) break;
                    Log.i(TAG, "not at the PC: " + (problem instanceof Wire.Problem named ? named.code : "lost"));
                    if (way != null) way.wire().networkChanged();
                    Thread.sleep(PAUSES_MS[Math.min(failures++, PAUSES_MS.length - 1)]);
                }
            }
        } catch (InterruptedException stopped) {
            // end()
        } finally {
            beating.interrupt();
            used.forEach(Line::close);
            if (way != null) core.giveBack();
        }
        if (!ended) over.accept(isOff);
    }

    /** By this the PC knows that the app still lives, for the connections in use as well. */
    private void beat() {
        byte[] beat = new byte[Wire.PACKET];
        try {
            while (!ended) {
                Thread.sleep(Wire.TUNNEL_BEAT_MS);
                Line.Streams there = atPc;
                if (there == null) continue;
                int length = Wire.beat(beat, false, ++beats);
                try {
                    synchronized (there) {
                        there.out().write(beat, 0, length);
                    }
                } catch (IOException gone) {
                    // whoever reads there notices it too
                }
            }
        } catch (InterruptedException stopped) {
            // end()
        }
    }

    /** Waits at the PC until adb comes. What follows runs on threads of its own. */
    private void serveOne(Way way) throws IOException {
        Set<String> places = new LinkedHashSet<>(told);
        places.addAll(way.addrs());
        Line line = IrohLine.connectPatiently(way.wire(), way.endpoint(), List.copyOf(places), REACH_MS);
        waiting = line;
        boolean isTaken = false;
        try {
            if (ended) return;
            Line.Streams streams = line.open();
            streams.readTimeout(Wire.GREETING_MS);
            Handshake.run(streams.in(), streams.out(), way.caller(), 0, "adb", null);
            streams.readTimeout(0);
            greeted = SystemClock.elapsedRealtime();
            atPc = streams;
            Frame first = Wire.readFrame(streams.in(), "adb");
            if (first == null) throw new Wire.Problem("lost");
            Socket adbd = new Socket();
            try {
                adbd.connect(new InetSocketAddress(InetAddress.getByAddress(new byte[] {127, 0, 0, 1}), adbPort), LOCAL_MS);
                adbd.setTcpNoDelay(true);
            } catch (IOException closed) {       // adbd does not listen there: a reboot, or it was closed
                adbd.close();
                throw new Wire.Problem("need_adb");
            }
            used.add(line);
            isTaken = true;
            new Thread(() -> toPhone(line, streams, adbd, first), "opendex-adb-in").start();
            new Thread(() -> toPc(line, streams, adbd), "opendex-adb-out").start();
        } finally {
            atPc = null;
            waiting = null;
            if (!isTaken) line.close();
        }
    }

    private void toPhone(Line line, Line.Streams streams, Socket adbd, Frame first) {
        try {
            OutputStream out = adbd.getOutputStream();
            for (Frame frame = first; frame != null; frame = Wire.readFrame(streams.in(), "adb")) out.write(frame.body());
        } catch (IOException gone) {
            Log.i(TAG, "adb has left");
        }
        part(line, adbd);
    }

    private void toPc(Line line, Line.Streams streams, Socket adbd) {
        byte[] bytes = new byte[Wire.TUNNEL_LIMIT];
        try {
            InputStream in = adbd.getInputStream();
            for (int count = in.read(bytes); count > 0; count = in.read(bytes)) {
                synchronized (streams) {       // a last beat may still be on its way
                    Wire.writeRaw(streams.out(), Wire.TUNNEL, bytes, count);
                }
            }
        } catch (IOException gone) {
            Log.i(TAG, "adbd has left");
        }
        part(line, adbd);
    }

    /** Whichever way ends first ends the other. */
    private void part(Line line, Socket adbd) {
        used.remove(line);
        line.close();
        try {
            adbd.close();
        } catch (IOException alreadyGone) {
            // that is what was wanted
        }
    }
}
