package com.opendex.phone.link;

import androidx.annotation.Nullable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;

/**
 * TCP through {@code adb reverse}: the phone's own 127.0.0.1 leads to the PC. Who listens there is not known before the
 * handshake. Without the cable the connection is refused at once, which is normal and not worth a log line.
 */
final class UsbLine implements Line {
    private static final int CONNECT_MS = 300;
    private static final byte[] LOOPBACK = {127, 0, 0, 1};   // not "localhost": that could be the other family

    private final int port;

    UsbLine(int port) {
        this.port = port;
    }

    @Override
    public Streams open() throws IOException {
        Socket socket = new Socket();
        try {
            socket.setTcpNoDelay(true);
            socket.connect(new InetSocketAddress(InetAddress.getByAddress(LOOPBACK), port), CONNECT_MS);
            return new Channel(socket, socket.getInputStream(), socket.getOutputStream());
        } catch (IOException refused) {
            socket.close();
            throw refused;
        }
    }

    @Override
    public boolean datagram(byte[] packet, int length) {
        return false;
    }

    @Nullable
    @Override
    public byte[] receive() {
        return null;
    }

    @Override
    public int port() {
        return port;
    }

    @Override
    public String name() {
        return "usb";
    }

    @Override
    public void close() {}   // every channel is its own socket, and its owner closes it

    private record Channel(Socket socket, InputStream in, OutputStream out) implements Streams {
        @Override
        public void readTimeout(int ms) throws IOException {
            socket.setSoTimeout(ms);
        }

        @Override
        public void close() throws IOException {
            socket.close();
        }
    }
}
