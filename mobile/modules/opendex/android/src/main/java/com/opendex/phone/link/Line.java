package com.opendex.phone.link;

import androidx.annotation.Nullable;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** The way to the PC: a cable or, beside it, the local network. {@link LinkCore} speaks the same over both. */
interface Line {
    /** One reliable channel. Reading and writing may happen on two threads, {@link #close} on a third. */
    interface Streams extends Closeable {
        InputStream in();

        OutputStream out();

        /** A read that waits longer than this fails. */
        void readTimeout(int ms) throws IOException;
    }

    /** A new channel. Waits, so never on the UI or the link thread. */
    Streams open() throws IOException;

    /** Sends a packet that may get lost, or answers false when this line has only reliable channels. */
    boolean datagram(byte[] packet, int length);

    /** Waits for the next packet of that kind from the PC. Null at once when this line has only reliable channels. */
    @Nullable
    byte[] receive() throws IOException;

    /** The PC's port, which goes into the proof. */
    int port();

    /** {@code usb} or {@code wifi}, as the screens show it. */
    String name();

    void close();
}
