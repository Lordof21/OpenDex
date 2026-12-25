package com.opendex.phone.system;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class TiltTest {
    @Test
    public void aChosenDirectionEndsWhenThePhoneIsHeldThatWay() {
        for (int degrees : new int[] {90, 270, 61, 119, 241}) held("landscape", degrees, true);
        for (int degrees : new int[] {0, 359, 180, 45, 135}) held("landscape", degrees, false);
        for (int degrees : new int[] {0, 359, 331, 29, 180}) held("portrait", degrees, true);
        for (int degrees : new int[] {90, 270, 45, 315}) held("portrait", degrees, false);
    }

    @Test
    public void aPhoneOnTheTableSaysNothing() {
        held("landscape", -1, false);
        held("portrait", -1, false);
        held("auto", 0, false);
    }

    private static void held(String orientation, int degrees, boolean expected) {
        assertEquals(orientation + " at " + degrees, expected, Tilt.isHeld(orientation, degrees));
    }
}
