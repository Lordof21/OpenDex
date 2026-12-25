package com.opendex.phone.link;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;
import java.util.List;

/** QUIC through the local network. Both ends have proven who they are before this object exists. */
final class IrohLine implements Line {
    private static final int CHUNK = 64 * 1024;

    private final IrohWire.Peer peer;

    /** Waits at most {@code ms}. {@code endpoint} is the PC's identity, 64 hex digits. */
    static IrohLine connect(IrohWire wire, String endpoint, List<String> addrs, int ms) throws IOException {
        return new IrohLine(wire.connect(Handshake.bytes(endpoint), addrs, ms));
    }

    /** For adb, which does not survive a write that gave up after a second. */
    static IrohLine connectPatiently(IrohWire wire, String endpoint, List<String> addrs, int ms) throws IOException {
        return new IrohLine(wire.connect(Handshake.bytes(endpoint), addrs, ms, true));
    }

    private IrohLine(IrohWire.Peer peer) {
        this.peer = peer;
    }

    @Override
    public Streams open() throws IOException {
        IrohWire.Bi stream = peer.open();
        return new Channel(new In(stream), new Out(stream), stream);
    }

    /** Always true: on this line a packet that does not fit now is better lost than late. */
    @Override
    public boolean datagram(byte[] packet, int length) {
        peer.send(packet, length);
        return true;
    }

    @Override
    public byte[] receive() throws IOException {
        return peer.receive();
    }

    @Override
    public int port() {
        return 0;
    }

    @Override
    public String name() {
        return "wifi";
    }

    @Override
    public void close() {
        peer.close();
    }

    private record Channel(In in, Out out, IrohWire.Bi stream) implements Streams {
        @Override
        public void readTimeout(int ms) {
            in.timeout = ms;
        }

        @Override
        public void close() {
            stream.close();
        }
    }

    private static final class In extends InputStream {
        private final IrohWire.Bi stream;
        private byte[] held = {};
        private int at;
        private volatile int timeout;

        In(IrohWire.Bi stream) {
            this.stream = stream;
        }

        @Override
        public int read() throws IOException {
            byte[] one = new byte[1];
            return read(one, 0, 1) < 0 ? -1 : one[0] & 255;
        }

        @Override
        public int read(byte[] into, int from, int length) throws IOException {
            if (length == 0) return 0;
            if (at == held.length) {
                held = stream.read(CHUNK, timeout);
                at = 0;
                if (held.length == 0) return -1;
            }
            int count = Math.min(length, held.length - at);
            System.arraycopy(held, at, into, from, count);
            at += count;
            return count;
        }
    }

    private static final class Out extends OutputStream {
        private final IrohWire.Bi stream;

        Out(IrohWire.Bi stream) {
            this.stream = stream;
        }

        @Override
        public void write(int one) throws IOException {
            stream.write(new byte[] {(byte) one});
        }

        @Override
        public void write(byte[] bytes, int from, int length) throws IOException {
            boolean whole = from == 0 && length == bytes.length;
            stream.write(whole ? bytes : Arrays.copyOfRange(bytes, from, from + length));
        }
    }
}
