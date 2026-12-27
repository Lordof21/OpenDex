package com.opendex.tools.daemon;

import java.io.IOException;
import java.io.InputStreamReader;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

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

    private static final class Ended {
        final String text;
        /** -1: it did not end by itself. */
        final int code;

        Ended(String text, int code) {
            this.text = text;
            this.code = code;
        }
    }

    /** Deadlock-free & timeout-protected shell exec. stdout+stderr merged and always read to the end (a pipe nobody empties
     * fills up and holds the command). The 3 s ceiling is a WATCHDOG that kills the process and closes its pipe: reading to EOF first and only
     * then calling waitFor(3 s) never timed out a command that kept its output open (`sleep 8` returned after 8 s), and one such
     * command on the single-thread scheduler froze every tick, push and restore timer. What is kept of the output is capped. */
    private static Ended run(String cmd) {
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
                try { proc.getInputStream().close(); } catch (IOException ignored) { }       // a grandchild holding the pipe open still releases read()
            }, 3, TimeUnit.SECONDS);
            StringBuilder sb = new StringBuilder();
            try (Reader in = new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8)) {
                char[] buf = new char[8192];
                int n;
                while ((n = in.read(buf)) > 0) {
                    sb.append(buf, 0, Math.min(n, EXEC_MAX_CHARS - sb.length()));
                }
            } catch (IOException e) {
                if (!timedOut.get()) return new Ended("ERROR: " + e.getMessage(), -1);
            }
            if (timedOut.get()) return new Ended("ERROR: timeout", -1);
            boolean ended = proc.waitFor(1, TimeUnit.SECONDS);
            return new Ended(sb.toString().replace("\r\n", "\n").trim(), ended ? proc.exitValue() : -1);
        } catch (Throwable t) { return new Ended("ERROR: " + t.getMessage(), -1); }
        finally {
            if (kill != null) kill.cancel(false);
            if (p != null) p.destroyForcibly();
        }
    }

    public static String execCommand(String cmd) {
        return run(cmd).text;
    }

    /** Exit-code aware variant — `wm density`/`am display move-stack` print NOTHING
     * on success, so comparing execCommand()'s stdout ("") against "0" always lied. */
    public static boolean execCommandOk(String cmd) {
        return run(cmd).code == 0;
    }
}
