package com.opendex.phone.pad;

import static org.junit.Assert.assertEquals;

import com.opendex.phone.link.Requests;
import com.opendex.phone.link.Wire;
import org.json.JSONObject;
import org.junit.Test;

/** While the user learns, not one way leads to the PC. */
public class PracticeTest {
    private int told;
    private boolean learns;

    private final PadInput.Out out = new PadInput.Practice(new PadInput.Out() {
        @Override
        public void sendMotion(int mode, int gesture, long seq, long time, int x, int y) {
            told++;
        }

        @Override
        public void send(JSONObject message) {
            told++;
        }

        @Override
        public void request(JSONObject message, Requests.Answer answer) {
            told++;
        }

        @Override
        public void holdBeat(boolean on) {
            told++;
        }
    }, () -> learns);

    private void all() {
        out.sendMotion(0, 1, 0, 0, 5, 5);
        out.send(Wire.message("launcher"));
        out.request(Wire.message("seek"), result -> { });
        out.holdBeat(true);
    }

    @Test
    public void nothingReachesThePcWhileTheUserLearns() {
        learns = true;
        all();
        assertEquals(0, told);
        learns = false;
        all();
        assertEquals(4, told);
    }
}
