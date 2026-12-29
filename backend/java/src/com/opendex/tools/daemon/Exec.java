package com.opendex.tools.daemon;

import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** Shell commands run by the daemon itself, with a ceiling on the wait. */
public final class Exec {

    private Exec() {}

    /** Reads what a command writes, away from the thread that waits for it (and gives up). NOT `scheduler`: that one is single-threaded
     * and runs the very commands that are waited for. */
    private static final ExecutorService execReaders = Executors.newCachedThreadPool(r -> {
        Thread t = new Thread(r, "exec-reader");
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

    /** Deadlock-free & timeout-protected shell exec. stdout+stderr merged and always read to the end (a pipe nobody empties fills up and
     * holds the command). The 3 s ceiling is on the wait for that reading, not on the process: what the shell started keeps the output open
     * after the shell was killed (`sleep 8`), and closing the stream does not wake a blocked read everywhere. One such command on the
     * single-thread scheduler froze every tick, push and restore timer. What is kept of the output is capped. */
    private static Ended run(String cmd) {
        Process p = null;
        try {
            p = new ProcessBuilder("sh", "-c", cmd).redirectErrorStream(true).start();
            final Process proc = p;
            try { proc.getOutputStream().close(); } catch (IOException ignored) { }          // nothing to feed it: a command waiting on stdin ends
            Future<String> text = execReaders.submit(() -> drain(proc.getInputStream()));
            String out;
            try {
                out = text.get(3, TimeUnit.SECONDS);
            } catch (TimeoutException e) {
                return new Ended("ERROR: timeout", -1);
            } catch (ExecutionException e) {
                return new Ended("ERROR: " + e.getCause().getMessage(), -1);
            }
            boolean ended = proc.waitFor(1, TimeUnit.SECONDS);
            return new Ended(out.replace("\r\n", "\n").trim(), ended ? proc.exitValue() : -1);
        } catch (Throwable t) { return new Ended("ERROR: " + t.getMessage(), -1); }
        finally {
            if (p != null) p.destroyForcibly();
        }
    }

    private static String drain(InputStream stream) throws IOException {
        StringBuilder sb = new StringBuilder();
        try (Reader in = new InputStreamReader(stream, StandardCharsets.UTF_8)) {
            char[] buf = new char[8192];
            int n;
            while ((n = in.read(buf)) > 0) {
                sb.append(buf, 0, Math.min(n, EXEC_MAX_CHARS - sb.length()));
            }
        }
        return sb.toString();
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
