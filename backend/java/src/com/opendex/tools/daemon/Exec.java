package com.opendex.tools.daemon;


import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

import static com.opendex.tools.daemon.DaemonState.*;
import static com.opendex.tools.daemon.Reflect.*;
import static com.opendex.tools.daemon.Exec.*;
import static com.opendex.tools.daemon.MediaArtwork.*;
import static com.opendex.tools.daemon.MediaSessions.*;
import static com.opendex.tools.daemon.TaskLookup.*;
import static com.opendex.tools.daemon.TaskWindowing.*;
import static com.opendex.tools.daemon.DisplayControl.*;
import static com.opendex.tools.daemon.HardwareControl.*;

/** Shell commands run by the daemon itself, with a kill timer. */
public final class Exec {

    private Exec() {}

    /** Kills a command that outlived its ceiling. A thread of its own, NOT `scheduler`: `scheduler` is single-threaded and runs the very
     * commands this guards, so a killer queued on it would wait behind the stuck one. */
    public static final ScheduledExecutorService execKiller = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "exec-killer");
        t.setDaemon(true);
        return t;
    });
    public static final int EXEC_MAX_CHARS = 256 * 1024;

    /** Deadlock-free & timeout-protected shell exec. stdout+stderr merged (an
     * unread stderr stream filling its pipe buffer would otherwise hang
     * p.waitFor() forever). The 3 s ceiling is a WATCHDOG that kills the process and closes its pipe: reading to EOF first and only
     * then calling waitFor(3 s) never timed out a command that kept its output open (`sleep 8` returned after 8 s), and one such
     * command on the single-thread scheduler froze every tick, push and restore timer. Output is capped too. */
    public static String execCommand(String cmd) {
        Process p = null;
        ScheduledFuture<?> kill = null;
        final AtomicBoolean timedOut = new AtomicBoolean(false);
        try {
            p = new ProcessBuilder("sh", "-c", cmd).redirectErrorStream(true).start();
            final Process proc = p;
            try { proc.getOutputStream().close(); } catch (IOException ignored) { }          // nothing to feed it: a command waiting on stdin ends
            kill = execKiller.schedule(() -> {
                timedOut.set(true);
                proc.destroyForcibly();
                try { proc.getInputStream().close(); } catch (IOException ignored) { }       // a grandchild holding the pipe open still releases readLine()
            }, 3, TimeUnit.SECONDS);
            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
                String l;
                while (sb.length() < EXEC_MAX_CHARS && (l = br.readLine()) != null) {
                    if (sb.length() > 0) sb.append("\n");
                    sb.append(l);
                }
            } catch (IOException e) {
                if (!timedOut.get()) return "ERROR: " + e.getMessage();
            }
            if (timedOut.get()) return "ERROR: timeout";
            proc.waitFor(1, TimeUnit.SECONDS);
            return sb.toString().trim();
        } catch (Throwable t) { return "ERROR: " + t.getMessage(); }
        finally {
            if (kill != null) kill.cancel(false);
            if (p != null) p.destroyForcibly();
        }
    }

    /** Exit-code aware variant — `wm density`/`am display move-stack` print NOTHING
     * on success, so comparing execCommand()'s stdout ("") against "0" always lied. */
    public static boolean execCommandOk(String cmd) {
        Process p = null;
        try {
            p = new ProcessBuilder("sh", "-c", cmd).redirectErrorStream(true).start();
            boolean finished = p.waitFor(3, TimeUnit.SECONDS);
            if (!finished) { p.destroyForcibly(); return false; }
            return p.exitValue() == 0;
        } catch (Throwable t) { return false; }
        finally { if (p != null) p.destroy(); }
    }
}
