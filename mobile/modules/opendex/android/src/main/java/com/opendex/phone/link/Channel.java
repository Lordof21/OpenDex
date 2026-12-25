package com.opendex.phone.link;

import java.io.Closeable;
import java.io.IOException;

/** A channel beside {@code control}, for one file or one picture. It ends with the connection. */
public final class Channel implements Closeable {
    private final Line.Streams streams;

    Channel(Line.Streams streams) {
        this.streams = streams;
    }

    /** Waits while the line has no room. */
    public void write(int kind, byte[] body, int length) throws IOException {
        Wire.writeRaw(streams.out(), kind, body, length);
    }

    /** From any thread; who is writing gets an exception. */
    @Override
    public void close() {
        try {
            streams.close();
        } catch (IOException alreadyGone) {
            // closing a socket that the other side has closed
        }
    }
}
