package com.opendex.phone.link;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.Test;

public class RaceTest {
    @Test
    public void theCableGoesFirstAndTheNetworkStaysBehind() throws Exception {
        Race race = new Race(5_000);
        assertTrue(race.cableMay());
        CompletableFuture<Boolean> air = CompletableFuture.supplyAsync(race::airMay);
        race.cableEnded(true);
        assertFalse(air.get(2, TimeUnit.SECONDS));
    }

    @Test
    public void theNetworkGoesWhenTheCableLeadsToNobody() throws Exception {
        Race race = new Race(5_000);
        CompletableFuture<Boolean> air = CompletableFuture.supplyAsync(race::airMay);
        race.cableEnded(false);
        assertTrue(air.get(2, TimeUnit.SECONDS));
    }

    @Test
    public void aCableThatFailsAtTheLastStepLeavesTheNetwork() throws Exception {
        Race race = new Race(1);
        assertTrue(race.cableMay());
        CompletableFuture<Boolean> air = CompletableFuture.supplyAsync(race::airMay);
        Thread.sleep(50);
        assertFalse("it still waits for the cable's end", air.isDone());
        race.cableEnded(false);
        assertTrue(air.get(2, TimeUnit.SECONDS));
    }

    @Test
    public void aCableThatTakesTooLongHasLost() {
        Race race = new Race(1);
        assertTrue(race.airMay());
        assertFalse(race.cableMay());
    }
}
