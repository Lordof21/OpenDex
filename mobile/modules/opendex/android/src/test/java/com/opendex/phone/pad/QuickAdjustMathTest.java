package com.opendex.phone.pad;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.opendex.phone.pad.QuickAdjustMath.End;
import com.opendex.phone.pad.QuickAdjustMath.Kind;
import com.opendex.phone.pad.QuickAdjustMath.Rows;
import com.opendex.phone.pad.QuickAdjustMath.Surface;
import com.opendex.phone.pad.QuickAdjustMath.Target;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

/** A phone of 68 by 150 mm, two fingers 16 mm apart, a sample every 8 ms. */
public class QuickAdjustMathTest {
    private static final Surface UPRIGHT = new Surface(68, 150, 144);
    private static final Surface SIDEWAYS = new Surface(150, 68, 62);
    private static final double APART = 16;
    private static final long STEP_MS = 8;
    private static final double SLOW = 25;     // mm/s, slower than the slowest that counts
    private static final double FAST = 250;
    private static final int MINUTE = 60_000;

    private final List<String> felt = new ArrayList<>();
    private final QuickAdjustMath math = new QuickAdjustMath(felt::add);
    private double x;
    private double y;
    private long now;

    private static Target volume(double level) {
        return new Target(Kind.VOLUME, level, -1, -1, false, 0, 0);
    }

    private static Target video(double pos, double len) {
        return new Target(Kind.VIDEO, -1, pos, len, false, 0, 0);
    }

    private static Target arrows() {
        return new Target(Kind.ARROWS, -1, -1, -1, false, 0, 0);
    }

    private boolean land(Target target, Surface surface, double x, double y) {
        this.x = x;
        this.y = y;
        felt.clear();
        return math.begin(target, surface, x - APART / 2, y, x + APART / 2, y, now);
    }

    /** Both fingers, at a steady speed in mm/s. Returns what was said on the way, without `move`. */
    private String go(double dx, double dy, double speed) {
        int samples = (int) Math.max(1, Math.round(Math.hypot(dx, dy) / speed * 1_000 / STEP_MS));
        StringBuilder said = new StringBuilder();
        double fromX = x;
        double fromY = y;
        for (int i = 1; i <= samples; i++) {
            x = fromX + dx * i / samples;
            y = fromY + dy * i / samples;
            now += STEP_MS;
            String one = math.move(x - APART / 2, y, x + APART / 2, y, now);
            if (!one.equals("move")) said.append(one).append(' ');
        }
        return said.toString().trim();
    }

    /** Fingers that stay where they are, on a panel that says nothing then. */
    private void rest(long ms) {
        for (long end = now + ms; now < end; ) {
            now += STEP_MS;
            math.tick(now);
        }
    }

    // --- volume ---

    @Test
    public void everyMillimetreAndAHalfIsTwoPercent() {
        assertTrue(land(volume(40), UPRIGHT, 34, 90));
        go(0, -1.4, SLOW);
        assertEquals(40, math.value, 0);
        go(0, -0.2, SLOW);
        assertEquals("the first step is part of the way", 42, math.value, 0);
        go(0, -13.4, SLOW);
        assertEquals(60, math.value, 0);
        assertEquals(20, math.delta, 0);
        assertEquals("one for each ten", 2, felt.size());
        assertEquals(End.SET, math.release());
    }

    @Test
    public void theFirstAxisIsKept() {
        land(volume(40), UPRIGHT, 34, 90);
        go(3, 0, SLOW);
        assertEquals("to the right is louder", 44, math.value, 0);
        go(0, -30, SLOW);
        assertEquals(44, math.value, 0);
        go(-6, 0, SLOW);
        assertEquals(36, math.value, 0);
    }

    @Test
    public void theWayBackFromAnEndCountsAtOnce() {
        land(volume(91), UPRIGHT, 34, 120);
        go(0, -40, FAST);
        assertEquals(100, math.value, 0);
        go(0, 3, SLOW);
        assertEquals(95, math.value, 0);
        land(volume(5), UPRIGHT, 34, 80);
        go(0, 40, FAST);
        assertEquals(0, math.value, 0);
    }

    @Test
    public void aLevelThatNobodyKnowsIsNotTouched() {
        assertFalse(land(volume(-1), UPRIGHT, 34, 90));
    }

    @Test
    public void aRestThatTremblesSetsNothing() {
        land(volume(40), UPRIGHT, 34, 90);
        go(0.5, 0.5, SLOW);
        assertEquals(End.NONE, math.release());
    }

    // --- the stages ---

    @Test
    public void whatOneSwipeIsWorth() {
        double[][] seconds = {   // length; fine, normal and coarse, each for the slowest and the fastest finger
            {60, 10 / 3.0, 10, 40 / 3.0, 80 / 3.0, 30, 60},
            {240, 5, 15, 20, 40, 45, 90},
            {2_700, 5, 15, 135, 270, 405, 810},
            {7_200, 5, 15, 180, 360, 600, 1_800},
            {-1, 5, 15, 20, 40, 45, 90},
        };
        for (double[] row : seconds) {
            for (int stage = QuickAdjustMath.FINE; stage <= QuickAdjustMath.COARSE; stage++) {
                String what = row[0] + " s, stage " + stage;
                assertEquals(what, row[1 + 2 * stage], QuickAdjustMath.swipeRange(stage, row[0], false), 1e-9);
                assertEquals(what, row[2 + 2 * stage], QuickAdjustMath.swipeRange(stage, row[0], true), 1e-9);
            }
        }
    }

    @Test
    public void aSwipeOfTheHandGivesThatMuch() {
        for (int minutes : new int[] {1, 4, 45, 120}) {
            double length = minutes * MINUTE;
            for (int stage = QuickAdjustMath.FINE; stage <= QuickAdjustMath.COARSE; stage++) {
                assertEquals("slow", QuickAdjustMath.swipeRange(stage, minutes * 60, false) * 1_000,
                    swipe(length, stage, SLOW), 5);
                double most = QuickAdjustMath.swipeRange(stage, minutes * 60, true) * 1_000;
                double fast = swipe(length, stage, FAST);
                assertTrue(minutes + " min, " + stage + ": " + fast, fast <= most && fast > most * 0.93);
            }
        }
    }

    /** From the middle of the video: 5 mm until it begins, then 30 mm in the stage; doubled to a whole swipe. */
    private double swipe(double length, int stage, double speed) {
        land(video(length / 2, length), new Surface(120, 150, 144), 40, 100);
        go(0, stage == QuickAdjustMath.COARSE ? -13 : stage == QuickAdjustMath.FINE ? 13 : 0, SLOW);
        go(5, 0, speed);
        double before = math.value;
        go(30, 0, speed);
        assertEquals(stage, math.stage);
        return 2 * (math.value - before);
    }

    @Test
    public void whatWasGatheredStaysWhenTheStageChanges() {
        land(video(30 * MINUTE, 60 * MINUTE), UPRIGHT, 20, 100);
        go(20, 0, SLOW);
        double normal = math.delta;
        assertEquals(15 * 3_000, normal, 5);
        go(0, -11.9, SLOW);
        assertEquals(QuickAdjustMath.NORMAL, math.stage);
        go(0, -0.2, SLOW);
        assertEquals(QuickAdjustMath.COARSE, math.stage);
        assertEquals(normal, math.delta, 1e-6);
        go(0, 4, SLOW);
        assertEquals("not yet back", QuickAdjustMath.COARSE, math.stage);
        go(0, 0.2, SLOW);
        assertEquals(QuickAdjustMath.NORMAL, math.stage);
        go(0, 20, SLOW);
        assertEquals(QuickAdjustMath.FINE, math.stage);
        assertEquals(List.of("start", "start", "start"), felt);
    }

    @Test
    public void aSlantedSwipeStaysInItsStage() {
        land(video(30 * MINUTE, 60 * MINUTE), new Surface(120, 150, 144), 20, 100);
        go(60, -60 * Math.tan(Math.toRadians(10)), FAST);
        assertEquals(QuickAdjustMath.NORMAL, math.stage);
    }

    @Test
    public void closeToTheBorderTheStageBeginsEarlier() {
        land(video(30 * MINUTE, 60 * MINUTE), UPRIGHT, 34, 142);   // 8 mm are left below it
        go(0, 6.9, SLOW);
        assertEquals(QuickAdjustMath.NORMAL, math.stage);
        go(0, 0.2, SLOW);
        assertEquals(QuickAdjustMath.FINE, math.stage);
        go(0, -2.3, SLOW);
        assertEquals(QuickAdjustMath.FINE, math.stage);
        go(0, -0.3, SLOW);
        assertEquals(QuickAdjustMath.NORMAL, math.stage);
    }

    // --- winding a video ---

    @Test
    public void aVideoBeginsAfterFiveMillimetresWhereItIsThen() {
        now = 10_000;
        Target playing = new Target(Kind.VIDEO, -1, 60_000, 600_000, true, 4_000, 0);
        assertTrue(land(playing, UPRIGHT, 20, 100));
        go(4.9, 0, SLOW);
        assertEquals(End.NONE, math.release());
        go(0.2, 0, SLOW);
        assertEquals(60_000 + now - 4_000, math.value, 0);
        go(10, 0, SLOW);
        assertEquals("30 seconds in a swipe", 5_000, math.delta, 5);
        assertEquals(End.SEEK, math.release());
    }

    @Test
    public void backToTheStartIsNoSeek() {
        land(video(5 * MINUTE, 10 * MINUTE), UPRIGHT, 20, 100);
        go(20, 0, SLOW);
        go(-13.5, 0, SLOW);
        assertEquals("within two millimetres", 0, math.delta, 0);
        assertEquals("tick", felt.get(felt.size() - 1));
        assertEquals(End.NONE, math.release());
    }

    @Test
    public void aVideoHasTwoEnds() {
        land(video(5_000, 10 * MINUTE), UPRIGHT, 50, 100);
        go(-30, 0, FAST);
        assertEquals(0, math.value, 0);
        go(10, 0, SLOW);
        assertTrue("the way back counts at once", math.value > 4_000);
        land(video(0, -1), UPRIGHT, 20, 100);
        go(35, 0, FAST);
        assertTrue("without a length there is no upper end", math.value > 10_000);
    }

    @Test
    public void withoutAPlaceThereIsNothingToWind() {
        assertFalse("live, or a player that does not say", land(video(-1, -1), UPRIGHT, 34, 100));
    }

    // --- resting at the border ---

    @Test
    public void aFingerAtTheBorderWindsOn() {
        land(video(30 * MINUTE, 60 * MINUTE), UPRIGHT, 30, 100);
        go(24.5, 0, SLOW);                     // the front finger is 5.5 mm from the border
        double before = math.delta;
        rest(220);
        assertEquals(before, math.delta, 0);
        assertEquals(0, math.edge);
        rest(24);
        assertEquals(1, math.edge);
        rest(2_000);
        // Half a swipe's 180 to 360 s in every second, and more as the time goes on.
        double wound = math.delta - before;
        assertTrue("" + wound, wound > 180_000 && wound < 300_000);
        go(-3, 0, SLOW);
        assertEquals("not three millimetres inside", 1, math.edge);
        go(-0.6, 0, SLOW);
        assertEquals(0, math.edge);
        assertEquals(-1, math.nextDeadline());
    }

    @Test
    public void theBorderWindsWithTheChosenSpeed() {
        double[] wound = new double[3];
        for (int stage = 0; stage < 3; stage++) {
            land(video(30 * MINUTE, 60 * MINUTE), UPRIGHT, 34, 100);
            go(0, 15 * (1 - stage), SLOW);
            go(20.5, 0, SLOW);
            assertEquals(stage, math.stage);
            rest(300);
            double before = math.delta;
            rest(1_000);
            wound[stage] = math.delta - before;
        }
        assertTrue(wound[0] > 0 && wound[1] > wound[0] * 1.5 && wound[2] > wound[1] * 1.5);
    }

    @Test
    public void whoBeginsAtTheBorderHasToLeaveItFirst() {
        land(video(30 * MINUTE, 60 * MINUTE), UPRIGHT, 55, 100);   // the front finger is 5 mm from the border
        go(-5.5, 0, SLOW);                     // began to wind, and is 10.5 mm from it
        go(5, 0, SLOW);
        rest(400);
        assertEquals("it was away far enough", 1, math.edge);
        land(video(30 * MINUTE, 60 * MINUTE), UPRIGHT, 56, 100);
        go(-5, 0, SLOW);
        go(4, 0, SLOW);
        rest(400);
        assertEquals("it was not", 0, math.edge);
    }

    @Test
    public void theLeftBorderWindsBack() {
        land(video(30 * MINUTE, 60 * MINUTE), UPRIGHT, 34, 100);
        go(-20.5, 0, SLOW);
        rest(1_000);
        assertEquals(-1, math.edge);
        assertTrue(math.delta < -60_000);
    }

    // --- the way out ---

    @Test
    public void liftingOnTheWayOutChangesNothing() {
        land(video(5 * MINUTE, 10 * MINUTE), UPRIGHT, 20, 90);
        assertEquals("near the fingers", 120, math.out, 0);
        go(14, 0, SLOW);
        assertEquals("cancel_in", go(0, 45, FAST));
        assertTrue(math.isOut);
        assertEquals(End.NONE, math.release());
        assertEquals("too far down is still on it, and so are three millimetres above", "", go(0, -24, SLOW));
        assertEquals("cancel_out", go(0, -3, SLOW));
        assertEquals(End.SEEK, math.release());
    }

    @Test
    public void theWayOutStaysAboveTheSystemsArea() {
        land(video(5 * MINUTE, 10 * MINUTE), UPRIGHT, 34, 112);
        assertEquals(UPRIGHT.floor() - 4, math.out, 0);
    }

    @Test
    public void whoBeginsBesideItFindsItAbove() {
        land(video(5 * MINUTE, 10 * MINUTE), UPRIGHT, 34, 125);
        assertEquals(28, math.out, 0);
        assertEquals(QuickAdjustMath.LOW, math.placement);
        go(6, 0, SLOW);
        assertEquals("cancel_in", go(0, -95, FAST));
    }

    @Test
    public void aLevelNeedsNoWayOut() {
        land(volume(40), UPRIGHT, 34, 90);
        assertEquals(-1, math.out, 0);
        assertEquals("", go(0, 50, FAST));
    }

    // --- where the readout is ---

    @Test
    public void theHandNeverCoversTheReadout() {
        assertTrue(land(video(1, 10 * MINUTE), UPRIGHT, 34, 68));
        assertEquals(QuickAdjustMath.FULL, math.placement);
        assertTrue(land(video(1, 10 * MINUTE), UPRIGHT, 34, 67.9));
        assertEquals(QuickAdjustMath.LINE, math.placement);
        assertTrue(land(video(1, 10 * MINUTE), UPRIGHT, 34, 42));
        assertFalse(land(video(1, 10 * MINUTE), UPRIGHT, 34, 41.9));
        assertTrue(land(video(1, 10 * MINUTE), SIDEWAYS, 30, 34));
        assertEquals(QuickAdjustMath.SIDE, math.placement);
        assertFalse(land(video(1, 10 * MINUTE), SIDEWAYS, 30, 33.9));
    }

    // --- a player that only knows its arrow keys ---

    @Test
    public void arrowsComeInStepsOfFiveMillimetres() {
        assertTrue(land(arrows(), new Surface(150, 160, 154), 30, 100));
        go(4.9, 0, SLOW);
        assertEquals(End.NONE, math.release());
        go(0.2, 0, SLOW);
        assertEquals(1, math.value, 0);
        go(70, 0, SLOW);
        assertEquals(12, math.value, 0);
        go(-5, 0, SLOW);
        assertEquals(11, math.value, 0);
        rest(1_000);
        assertEquals("no border", 11, math.value, 0);
        assertEquals(End.ARROWS, math.release());
        land(arrows(), UPRIGHT, 50, 100);
        go(-11, 0, SLOW);
        assertEquals(-2, math.value, 0);
    }

    // --- another source ---

    /** The second one is the chosen one, and larger. */
    private static final Rows ROWS = new Rows(3, 50, new double[] {22, 31, 47}, new double[] {30, 46, 55});

    @Test
    public void theRowUnderTheFingerIsMeant() {
        double[][] way = {   // where the finger is, and the row that it means
            {30.7, 0}, {30.9, 1}, {46.7, 1}, {47.5, 2}, {80, 2}, {46.3, 2}, {46, 1}, {30.3, 1}, {30, 0}, {5, 0},
        };
        math.sourceBegin(volume(40), ROWS, 25);
        assertEquals(0, math.source);
        for (double[] step : way) {
            int before = math.source;
            assertEquals("at " + step[0], step[1] != before, math.sourceMove(step[0]));
            assertEquals("at " + step[0], step[1], math.source, 0);
        }
    }

    @Test
    public void aFingerMayLandAnywhereAndSkipRows() {
        math.sourceBegin(volume(40), ROWS, 50);
        assertEquals(2, math.source);
        assertTrue(math.sourceMove(24));
        assertEquals(0, math.source);
    }

    @Test
    public void theAreaIsTheList() {
        assertTrue(QuickAdjustMath.isSourceArea(ROWS, 10, 30.5));
        assertFalse(QuickAdjustMath.isSourceArea(ROWS, 2, 30));
        assertFalse("beside it the fingers adjust", QuickAdjustMath.isSourceArea(ROWS, 51, 30));
        assertFalse(QuickAdjustMath.isSourceArea(ROWS, 10, 56));
        assertFalse("without one there is nothing to choose", QuickAdjustMath.isSourceArea(null, 10, 30));
    }
}
