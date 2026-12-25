package com.opendex.phone.link;

import androidx.annotation.Nullable;
import java.io.Closeable;
import java.io.IOException;

/** A channel beside {@code control}, for one file or one live picture. It ends with the connection. */
public final class Channel implements Closeable {
    private final Line.Streams streams;
    private final String name;

    Channel(Line.Streams streams, String name) {
        this.streams = streams;
        this.name = name;
    }

    /** Waits for the next frame for as long as it takes. Null when the PC has ended the channel. */
    @Nullable
    public Wire.Frame read() throws IOException {
        return Wire.readFrame(streams.in(), name);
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
