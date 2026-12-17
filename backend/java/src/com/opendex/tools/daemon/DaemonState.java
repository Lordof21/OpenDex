package com.opendex.tools.daemon;

import android.content.Context;
import com.opendex.tools.Log;
import com.opendex.tools.SystemContext;

import java.util.*;
import java.util.concurrent.*;

import static com.opendex.tools.daemon.DaemonState.*;
import static com.opendex.tools.daemon.Reflect.*;
import static com.opendex.tools.daemon.Exec.*;
import static com.opendex.tools.daemon.MediaArtwork.*;
import static com.opendex.tools.daemon.MediaSessions.*;
import static com.opendex.tools.daemon.TaskLookup.*;
import static com.opendex.tools.daemon.TaskWindowing.*;
import static com.opendex.tools.daemon.DisplayControl.*;
import static com.opendex.tools.daemon.HardwareControl.*;

/** What the daemon's subsystems share: the scheduler, the start time, the system context and the connected clients. */
public final class DaemonState {

    private DaemonState() {}

    public static final long START_TIME_MS = System.currentTimeMillis();
    public static final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor();
    public static Context getSystemContext() {
        Context ctx = SystemContext.get();
        if (ctx == null) Log.error("Context", "SystemContext init failed: " + SystemContext.lastError());
        return ctx;
    }
    public static String sanitizePkg(String pkg) {
        if (pkg == null) return null;
        String t = pkg.trim();
        return (t.isEmpty() || "null".equalsIgnoreCase(t) || "undefined".equalsIgnoreCase(t)) ? null : pkg;
    }


    /** The control clients, as the subsystems see them: is anybody listening, and how to push an event to all of them. */
    public interface Clients {
        boolean isEmpty();

        void broadcast(String msg);
    }

    /** Set by OpenDexDaemon when it loads. A CLI tool that reuses a subsystem (MediaBridge) has no clients. */
    public static volatile Clients clients = new Clients() {
        public boolean isEmpty() {
            return true;
        }

        public void broadcast(String msg) {}
    };
}
