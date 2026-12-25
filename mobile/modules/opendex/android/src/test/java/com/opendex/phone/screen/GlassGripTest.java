package com.opendex.phone.screen;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class GlassGripTest {
    private final GlassGrip grip = new GlassGrip(20);

    private void hold(long rest) {
        assertFalse(grip.down(0, 50, 500, 0));
        assertFalse(grip.down(1, 400, 500, rest));
    }

    @Test
    public void aFingerRestsAndTwoOthersEnlarge() {
        hold(300);
        assertTrue(grip.down(2, 600, 500, 320));
        assertTrue(grip.isActive());
        grip.move(1, 300, 500);
        grip.move(2, 700, 500);
        grip.moved();
        assertEquals(2, grip.ratio, 1e-9);
        assertEquals(500, grip.x, 1e-9);
        grip.move(1, 330, 540);
        grip.move(2, 730, 540);
        grip.moved();
        assertEquals(1, grip.ratio, 1e-9);
        assertEquals(30, grip.dx, 1e-9);
        assertEquals(40, grip.dy, 1e-9);
    }

    @Test
    public void afterOneLiftsNothingJumpsAndTheRestIsSwallowed() {
        hold(300);
        grip.down(2, 600, 500, 320);
        grip.up(2);
        grip.move(1, 410, 500);
        grip.moved();
        assertEquals(1, grip.ratio, 1e-9);
        assertEquals(10, grip.dx, 1e-9);
        grip.up(0);
        assertTrue(grip.isActive());
        grip.up(1);
        assertFalse(grip.isActive());
    }

    @Test
    public void threeThatLandTogetherAreAShortcut() {
        hold(60);
        assertFalse(grip.down(2, 600, 500, 90));
        assertFalse(grip.isActive());
    }

    @Test
    public void aFingerThatHasMovedDoesNotRest() {
        grip.down(0, 50, 500, 0);
        grip.move(0, 80, 500);
        grip.moved();
        grip.down(1, 400, 500, 300);
        assertFalse(grip.down(2, 600, 500, 320));
    }
}
