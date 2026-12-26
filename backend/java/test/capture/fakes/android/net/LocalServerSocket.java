package android.net;

import java.io.Closeable;
import java.io.IOException;
import java.util.concurrent.LinkedBlockingQueue;

/** Test stand-in: hands out what the test put into the queue; an exception there is thrown by accept(). */
public class LocalServerSocket implements Closeable {
    public static final LinkedBlockingQueue<Object> coming = new LinkedBlockingQueue<>();

    public LocalServerSocket(String name) {}

    public LocalSocket accept() throws IOException {
        try {
            Object next = coming.take();
            if (next instanceof IOException) throw (IOException) next;
            return (LocalSocket) next;
        } catch (InterruptedException e) {
            throw new IOException(e);
        }
    }

    @Override public void close() {}
}
