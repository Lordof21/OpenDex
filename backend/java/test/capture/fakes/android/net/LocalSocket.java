package android.net;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.OutputStream;

/** Test stand-in: a connection that keeps what was written to it. */
public class LocalSocket implements Closeable {
    public final ByteArrayOutputStream written = new ByteArrayOutputStream();
    public volatile boolean closed;
    /** The other end left before we asked who it was. */
    public boolean gone;

    public Credentials getPeerCredentials() throws IOException {
        if (gone) throw new IOException("Transport endpoint is not connected");
        return new Credentials();
    }

    public OutputStream getOutputStream() { return written; }
    public void shutdownInput() {}
    public void shutdownOutput() {}
    @Override public void close() { closed = true; }
}
