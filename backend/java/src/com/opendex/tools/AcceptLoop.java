package com.opendex.tools;

import java.io.Closeable;
import java.io.IOException;

/**
 * Takes connections for as long as the process lives. One connection that goes wrong (its peer left at once, the process was out
 * of file descriptors for a moment) costs that connection and nothing else: an accept loop that ended with it left the phone's
 * audio channel, or the whole daemon, deaf until the next restart, with every other thread alive and nothing to see from outside.
 */
final class AcceptLoop {

    interface Source<S> {
        S accept() throws IOException;
    }

    interface Handler<S> {
        /** Must hand the connection on (a thread of its own); closes it when it is not wanted. */
        void handle(S connection) throws Exception;
    }

    /** This many in a row, a listening socket is gone and not merely busy. */
    static final int GIVE_UP_AFTER = 50;
    private static final long PAUSE_MS = 100;

    private AcceptLoop() {}

    /** Returns when {@link #GIVE_UP_AFTER} accepts in a row have failed, or the thread is interrupted. */
    static <S extends Closeable> void run(String tag, Source<S> source, Handler<S> handler) {
        int failures = 0;
        while (failures < GIVE_UP_AFTER) {
            S connection = null;
            try {
                connection = source.accept();
                failures = 0;
                handler.handle(connection);
            } catch (Throwable t) {
                if (connection == null) failures++;
                if (failures <= 1) Log.warn(tag, "connection lost before it began: " + t);
                if (connection != null) {
                    try { connection.close(); } catch (Throwable ignored) {}
                    continue;
                }
                try {
                    Thread.sleep(PAUSE_MS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    return;
                }
            }
        }
        Log.error(tag, "the listening socket is gone");
    }
}
