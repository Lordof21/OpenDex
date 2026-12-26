package com.opendex.tools;

import android.net.LocalServerSocket;
import android.net.LocalSocket;

import java.io.IOException;

/** The daemon's own AudioStreamServer, given connections that go wrong and then a good one: does the good one hear anything? */
public final class AudioChannelHarness {
    public static void main(String[] args) throws Exception {
        for (String event : args) {
            if ("gone".equals(event)) {
                LocalSocket s = new LocalSocket();
                s.gone = true;
                LocalServerSocket.coming.add(s);
            } else if ("no_descriptor".equals(event)) {
                LocalServerSocket.coming.add(new IOException("accept failed: EMFILE (Too many open files)"));
            } else {
                throw new IllegalArgumentException(event);
            }
        }
        LocalSocket good = new LocalSocket();
        LocalServerSocket.coming.add(good);
        AudioStreamServer.startAcceptLoop();
        for (int i = 0; i < 40 && good.written.size() < AudioStreamServer.HEADER + 4; i++) {
            Thread.sleep(50);
            AudioStreamServer.send(1, 0, 0, new byte[] {1, 2, 3, 4}, 4);
        }
        System.out.println("RESULT heard=" + (good.written.size() >= AudioStreamServer.HEADER + 4));
        System.exit(0);
    }
}
