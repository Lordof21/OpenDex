package com.opendex.tools;

import android.net.LocalSocket;

final class Sockets {

    private Sockets() {}

    /** Closing alone does not wake a thread that waits inside a read or a write of this socket; shutting it down does. */
    static void end(LocalSocket socket) {
        try { socket.shutdownInput(); } catch (Throwable ignored) {}
        try { socket.shutdownOutput(); } catch (Throwable ignored) {}
        try { socket.close(); } catch (Throwable ignored) {}
    }
}
