package com.opendex.tools;

import java.io.PrintWriter;
import java.util.ArrayDeque;
import java.util.function.Consumer;

/** One connected PC: what is sent to it goes through a queue and a thread of its own, so that a slow one holds nobody up. */
final class ClientConnection {
    private static final int MAX_QUEUED_EVENTS = 64;
    /** A client that stops reading must not make us hold unbounded replies. */
    private static final long MAX_QUEUED_RESPONSE_BYTES = 32L * 1024 * 1024;

    private final Runnable hangUp;
    private final PrintWriter writer;
    private final Consumer<ClientConnection> onGone;
    /** Pushed events (media, focus, battery…): lossy by design — a slow client gets the newest, not a backlog. */
    private final ArrayDeque<String> events = new ArrayDeque<>();
    /** Replies to the client's own requests: NEVER dropped. A lost reply reads as a dead daemon to its caller. */
    private final ArrayDeque<String> responses = new ArrayDeque<>();
    private long queuedResponseBytes = 0;
    private final Thread writerThread;
    private boolean closed = false;          // guarded by this

    /**
     * @param hangUp ends the connection itself, also under a write that is still waiting
     * @param onGone called once, when the connection is over
     */
    ClientConnection(Runnable hangUp, PrintWriter writer, Consumer<ClientConnection> onGone) {
        this.hangUp = hangUp;
        this.writer = writer;
        this.onGone = onGone;
        this.writerThread = new Thread(this::writeLoop, "OpenDex-Writer");
        this.writerThread.setDaemon(true);
        this.writerThread.start();
    }

    /** A pushed event (lossy: the oldest queued event goes first when the client lags). */
    synchronized void enqueue(String json) {
        if (closed) return;
        if (events.size() >= MAX_QUEUED_EVENTS) events.pollFirst();
        events.addLast(json);
        notifyAll();
    }

    /** The reply to one of this client's requests (kept in order, sent before any pending event). */
    void enqueueResponse(String json) {
        boolean overflow;
        synchronized (this) {
            if (closed) return;
            responses.addLast(json);
            queuedResponseBytes += json.length();
            overflow = queuedResponseBytes > MAX_QUEUED_RESPONSE_BYTES;
            notifyAll();
        }
        if (overflow) {
            Log.warn("Conn", "Client is not reading its replies; dropping the connection");
            close();
        }
    }

    private synchronized String take() throws InterruptedException {
        while (!closed && responses.isEmpty() && events.isEmpty()) wait();
        if (closed) throw new InterruptedException();
        if (!responses.isEmpty()) {
            String r = responses.pollFirst();
            queuedResponseBytes -= r.length();
            return r;
        }
        return events.pollFirst();
    }

    private void writeLoop() {
        try {
            while (!Thread.currentThread().isInterrupted()) {
                writer.println(take());
                writer.flush();
                if (writer.checkError()) break; // PrintWriter swallows IOExceptions — this is the only signal
            }
        } catch (InterruptedException ignored) {
        } catch (Throwable t) { Log.warn("Conn", "Writer died: " + t.getMessage()); }
        finally { close(); }
    }

    void close() {
        synchronized (this) {
            if (closed) return;
            closed = true;
            notifyAll();
        }
        writerThread.interrupt();
        // The connection first: a write that waits for a client which does not read lets go of the writer only then, and
        // closing the writer waits for it.
        hangUp.run();
        try { writer.close(); } catch (Throwable ignored) {}
        onGone.accept(this);
    }
}
