package com.opendex.phone.pad;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import com.opendex.phone.pad.GestureMachine.Button;
import com.opendex.phone.pad.GestureMachine.Config;
import com.opendex.phone.pad.GestureMachine.State;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import org.junit.Before;
import org.junit.Test;

/** Plays fingers on a surface of 70 by 150 millimetres and compares what comes out, word for word. */
public class GestureMachineTest {
    private static final double SMALL = 9;    // the size of a fingertip
    private static final Button KEYBOARD = new Button("keyboard", 50, 130, 10, 10);

    private final List<String> said = new ArrayList<>();
    private final List<String> names = new ArrayList<>();
    private final Recorder recorder = new Recorder();
    private GestureMachine machine;
    private long now;

    @Before
    public void aPad() {
        machine = new GestureMachine(recorder);
        now = 1_000;
        settings("off", "middle", true, false);
    }

    private void settings(String strip, String threeTap, boolean tapDrag, boolean dragLock) {
        machine.configure(new Config(70, 150, new Button[] {KEYBOARD}, strip, threeTap, tapDrag, dragLock, false, null));
    }

    private void withLens() {
        machine.configure(new Config(70, 150, new Button[] {KEYBOARD}, "right", "middle", true, false, true, null));
    }

    // --- one finger ---

    @Test
    public void aTapPressesAndReleasesAfterTheHold() {
        tap(0, 30, 60, 100);
        assertSaid("rewind", "press left");
        assertEquals(State.TAP_HELD, machine.state());
        assertEquals(now + 180, machine.nextDeadline());
        rest(179);
        assertSaid();
        rest(1);
        assertSaid("release left", "end");
        assertEquals(State.IDLE, machine.state());
        assertNames("tap");
    }

    @Test
    public void aTapReleasesAtOnceWhenTapDragIsOff() {
        settings("off", "middle", false, false);
        tap(0, 30, 60, 100);
        assertSaid("rewind", "press left", "release left", "end");
        assertEquals(State.IDLE, machine.state());
    }

    @Test
    public void theLongestTapLasts240Milliseconds() {
        tap(0, 30, 60, 240);
        assertEquals(State.TAP_HELD, machine.state());
        machine.cancel();
        said.clear();
        tap(0, 30, 60, 241);
        assertSaid("end");
    }

    @Test
    public void aTapMayTremble2MillimetresAndThePointerGoesBack() {
        down(0, 30, 60);
        move(0, 31, 60);
        move(0, 32, 60);
        up(0);
        assertSaid("pointer 1.00 0.00", "rewind", "press left");
        assertNames("tap");
        machine.cancel();
        said.clear();
        down(0, 30, 60);
        move(0, 31, 60);
        move(0, 32.1, 60);
        up(0);
        assertSaid("pointer 1.10 0.00", "end");
        assertNames("tap", "move");
    }

    @Test
    public void aTapThatWentFarAndCameBackIsNoTap() {
        down(0, 30, 60);
        move(0, 34, 60);
        move(0, 30, 60);
        up(0);
        assertSaid("pointer -4.00 0.00", "end");
    }

    @Test
    public void thePointerStartsFromRestAfter08Millimetres() {
        down(0, 30, 60);
        move(0, 30.79, 60);
        assertEquals(State.ONE, machine.state());
        move(0, 30.81, 60);
        assertEquals(State.MOVE, machine.state());
        assertSaid();
        move(0, 31.81, 61);
        assertSaid("pointer 1.00 1.00");
        rest(500);
        up(0);
        assertSaid("end");
    }

    @Test
    public void aFingerThatOnlyRestsDoesNothing() {
        down(0, 30, 60);
        rest(2_000);
        up(0);
        assertSaid("end");
        assertEquals(State.IDLE, machine.state());
    }

    @Test
    public void aTapAtTheOuterEdgeIsThePalmButAMoveFromThereCounts() {
        for (double[] at : new double[][] {{3.9, 60}, {66.1, 60}, {30, 3.9}, {30, 146.1}}) {
            tap(0, at[0], at[1], 100);
            assertSaid("end");
        }
        tap(0, 4, 60, 100);
        assertEquals(State.TAP_HELD, machine.state());
        machine.cancel();
        said.clear();
        down(0, 1, 60);
        move(0, 3, 60);
        move(0, 6, 60);
        assertSaid("pointer 3.00 0.00");
    }

    // --- the lens ---

    @Test
    public void aRestingFingerOpensTheLensAndMovesThePointerOn() {
        withLens();
        down(0, 30, 60);
        rest(499);
        assertSaid();
        rest(1);
        assertSaid("lens on");
        move(0, 32, 60);
        move(0, 33, 60);
        assertSaid("pointer 1.00 0.00");
        up(0);
        assertSaid("end", "lens off");
        assertEquals(State.IDLE, machine.state());
    }

    @Test
    public void aFingerThatOnlyTremblesStillRestsAndOneThatMovesDoesNot() {
        withLens();
        down(0, 30, 60);
        move(0, 31, 60);
        rest(500);
        assertSaid("lens on");
        machine.cancel();
        up(0);
        said.clear();
        down(0, 30, 60);
        move(0, 31.1, 60);
        rest(2_000);
        up(0);
        assertSaid("end");
    }

    @Test
    public void noLensFromAButtonTheStripTheEdgeOrWithoutTheSetting() {
        withLens();
        for (double[] at : new double[][] {{55, 135}, {60, 60}, {2, 60}, {30, 148}}) {
            down(0, at[0], at[1]);
            rest(2_000);
            assertSaid();
            machine.cancel();
            up(0);
            said.clear();
        }
        settings("off", "middle", true, false);
        down(0, 30, 60);
        assertEquals(-1, machine.nextDeadline());
        rest(2_000);
        assertSaid();
    }

    @Test
    public void whateverEndsTheGestureClosesTheLens() {
        List<Runnable> ends = List.of(
            () -> down(1, 45, 60), () -> machine.cancel(), () -> machine.forget(),
            () -> {
                machine.move(0, 30, 60, 20);
                machine.moved(now);
            });
        for (Runnable end : ends) {
            withLens();
            down(0, 30, 60);
            rest(500);
            assertSaid("lens on");
            end.run();
            assertEquals("lens off", said.get(said.size() - 1));
            machine.cancel();
            up(0);
            up(1);
            said.clear();
        }
    }

    // --- tap, hold, drag ---

    @Test
    public void aSecondTapIsADoubleClick() {
        tap(0, 30, 60, 60);
        rest(100);
        tap(0, 31, 60, 60);
        rest(180);
        assertSaid("rewind", "press left", "rewind", "release left", "rewind", "press left", "release left", "end");
        assertNames("tap", "double_tap");
    }

    @Test
    public void aTremblingSecondTapIsADoubleClickAndNoTinyDrag() {
        tap(0, 30, 60, 60);
        said.clear();
        rest(100);
        down(0, 30, 60);
        move(0, 31, 60);
        move(0, 31.5, 60);
        up(0);
        assertSaid("pointer 0.50 0.00", "rewind", "release left", "rewind", "press left");
    }

    @Test
    public void aSecondTapAfterTheHoldIsANewClick() {
        tap(0, 30, 60, 60);
        rest(181);
        tap(0, 30, 60, 60);
        assertSaid("rewind", "press left", "release left", "end", "rewind", "press left");
        assertNames("tap", "tap");
    }

    @Test
    public void tapAndMoveDragsWithoutASecondPress() {
        dragging();
        assertSaid("rewind", "press left", "pointer 5.00 0.00");
        assertNames("tap", "drag");
        up(0);
        assertEquals(State.DRAG_LIFTED, machine.state());
        rest(399);
        assertSaid();
        rest(1);
        assertSaid("release left", "end");
    }

    @Test
    public void tapAndRestBecomesALongPress() {
        tap(0, 30, 60, 60);
        rest(50);
        down(0, 30, 60);
        said.clear();
        rest(239);
        assertEquals(State.DRAG_READY, machine.state());
        rest(1);
        assertEquals(State.DRAG, machine.state());
        assertSaid();
    }

    @Test
    public void aDragSurvivesALiftOf400Milliseconds() {
        dragging();
        up(0);
        said.clear();
        rest(399);
        down(1, 20, 60);
        move(1, 26, 60);
        assertSaid("pointer 6.00 0.00");
        up(1);
        rest(400);
        assertSaid("release left", "end");
    }

    @Test
    public void aTapAfterALiftLetsGo() {
        dragging();
        up(0);
        said.clear();
        rest(200);
        tap(0, 30, 60, 60);
        assertSaid("release left", "end");
        assertEquals(State.IDLE, machine.state());
    }

    @Test
    public void dragLockHoldsUntilATap() {
        settings("off", "middle", true, true);
        dragging();
        up(0);
        said.clear();
        assertEquals(-1, machine.nextDeadline());
        rest(60_000);
        assertSaid();
        down(0, 10, 60);
        move(0, 20, 60);
        up(0);
        assertSaid("pointer 10.00 0.00");
        rest(5_000);
        tap(0, 30, 60, 60);
        assertSaid("release left", "end");
    }

    @Test
    public void againstTheEdgeADragGoesOnByItself() {
        dragging();
        move(0, 64.9, 60);
        rest(400);
        move(0, 64.9, 60);                           // it came to rest: the push takes its slowest pace
        said.clear();
        move(0, 65, 60);
        assertSaid("pointer 0.10 0.00");
        assertEquals(now + 8, machine.nextDeadline());
        rest(8);
        assertSaid("pointer 0.40 0.00");
        rest(96);
        assertEquals(4.8, recorder.sumX(), 1e-6);    // 96 ms at 50 mm/s
        said.clear();
        move(0, 63.9, 60);
        assertEquals("the finger turned back", -1, machine.nextDeadline());
        rest(100);
        assertSaid("pointer 0.40 0.00", "pointer -1.10 0.00");
    }

    @Test
    public void aTremblingFingerAtTheLeftEdgeKeepsPushing() {
        dragging();
        for (double x = 30; x >= 4; x -= 1) move(0, x, 60);   // 125 mm/s
        said.clear();
        for (int i = 0; i < 50; i++) move(0, i % 2 == 0 ? 4.4 : 4, 60);
        assertEquals("400 ms, and no faster than anybody can stop", -40, recorder.sumX(), 4);
        assertTrue(machine.nextDeadline() > 0);
    }

    @Test
    public void aRestingFingerAtTheEdgeKeepsPushingAndALiftStopsIt() {
        dragging();
        move(0, 68, 60);
        move(0, 68, 60);
        assertTrue(machine.nextDeadline() > 0);
        up(0);
        said.clear();
        rest(399);
        assertSaid();
    }

    @Test
    public void aDragGoesOnWhileAnotherFingerTakesOver() {
        dragging();
        said.clear();
        down(1, 10, 100);
        assertSaid();
        up(0);
        assertEquals(State.DRAG, machine.state());
        move(1, 14, 100);
        assertSaid("pointer 4.00 0.00");
    }

    // --- two fingers ---

    @Test
    public void twoFingersTapTheRightButton() {
        down(0, 30, 60);
        down(1, 45, 62);
        rest(100);
        up(0);
        rest(40);
        up(1);
        assertSaid("end", "press right", "release right", "end");
        assertEquals(State.IDLE, machine.state());
        assertNames("tap2");
    }

    @Test
    public void twoFingersThatRestDoNotClick() {
        down(0, 30, 60);
        down(1, 45, 62);
        rest(241);
        up(0);
        up(1);
        assertSaid("end", "end");
    }

    @Test
    public void twoFingersScrollAfterOneMillimetreAndLoseNothing() {
        down(0, 30, 60);
        down(1, 45, 60);
        said.clear();
        move2(30, 60.9, 45, 60.9);
        assertEquals(State.TWO, machine.state());
        move2(30, 61.5, 45, 61.5);
        assertEquals(State.SCROLL, machine.state());
        assertSaid("scroll 0.00 1.50");
        move2(30, 64.5, 45, 64.5);
        assertSaid("scroll 0.00 3.00");
        up(0);
        assertSaid("end");
        move(1, 50, 80);
        assertSaid();
        up(1);
        assertSaid();
        assertEquals(State.IDLE, machine.state());
        assertNames("scroll");
    }

    @Test
    public void slowFingersScrollFromTheFirstHalfMillimetreAndLoseNothing() {
        down(0, 30, 60);
        down(1, 45, 60);
        said.clear();
        rest(240);
        double y = 60;
        for (int i = 0; i < 5; i++) {   // 6 mm a second
            y += 0.05;
            move2(30, y, 45, y);
        }
        assertEquals(State.TWO, machine.state());
        move2(30, 60.6, 45, 60.6);
        assertEquals(State.SCROLL, machine.state());
        assertSaid("scroll 0.00 0.60");
        move2(30, 60.5, 45, 60.5);   // and back, by as little
        assertSaid("scroll 0.00 -0.10");
        assertNames("scroll");
    }

    @Test
    public void aTapOfTwoFingersMayStillTremble() {
        down(0, 30, 60);
        down(1, 45, 60);
        said.clear();
        rest(200);
        move2(30, 60.9, 45, 60.9);
        up(0);
        up(1);
        assertNames("tap2");
    }

    @Test
    public void aSlowPinchIsNoScroll() {
        down(0, 30, 60);
        down(1, 40, 60);
        rest(300);
        for (double x = 40; x < 42.95; x += 0.1) {
            move2(30, 60, x, 60);
            assertEquals(State.TWO, machine.state());
        }
        move2(30, 60, 43.1, 60);
        assertEquals(State.PINCH, machine.state());
    }

    @Test
    public void spreadingThemFirstZooms() {
        down(0, 30, 60);
        down(1, 40, 60);
        said.clear();
        move2(28.6, 60, 41.5, 60);
        assertEquals(State.TWO, machine.state());
        move2(28.5, 60, 41.5, 60);
        assertEquals(State.PINCH, machine.state());
        assertSaid();
        move2(25, 60, 45, 60);
        assertSaid("pinch 1.538");
        up(1);
        assertSaid("end");
    }

    @Test
    public void zoomWithOneRestingFinger() {
        down(0, 30, 60);
        down(1, 40, 60);
        for (double x = 40; x <= 50; x += 0.5) move2(30, 60, x, 60);
        assertEquals(State.PINCH, machine.state());
    }

    @Test
    public void aSecondFingerEndsThePointer() {
        down(0, 30, 60);
        move(0, 35, 60);
        move(0, 36, 60);
        said.clear();
        down(1, 50, 60);
        assertSaid("end");
        assertEquals(State.TWO, machine.state());
    }

    @Test
    public void theThirdFingerCountsOnlyWithin100Milliseconds() {
        down(0, 20, 60);
        down(1, 35, 60);
        rest(100);
        down(2, 50, 60);
        assertEquals(State.THREE, machine.state());
        machine.cancel();
        upAll();
        said.clear();
        down(0, 20, 60);
        down(1, 35, 60);
        rest(101);
        down(2, 50, 60);
        assertEquals(State.TWO, machine.state());
        move2(20, 70, 35, 70);
        said.clear();
        move2(20, 71, 35, 71);
        assertSaid("scroll 0.00 1.00");
    }

    @Test
    public void aLateThirdFingerInTimeTurnsAScrollIntoThree() {
        down(0, 20, 60);
        down(1, 35, 60);
        move2(20, 62, 35, 62);
        assertEquals(State.SCROLL, machine.state());
        said.clear();
        down(2, 50, 60);
        assertSaid("end");
        assertEquals(State.THREE, machine.state());
    }

    // --- three and four fingers ---

    @Test
    public void threeFingersSwipeUpAndDownOnce() {
        three();
        move3(0, -4.9);
        assertSaid();
        move3(0, -0.1);
        assertSaid("swipe 3 up");
        move3(0, -30);
        assertSaid();
        upAll();
        assertSaid();
        assertEquals(State.IDLE, machine.state());
        three();
        move3(0, 5);
        assertSaid("swipe 3 down");
        assertNames("swipe3_up", "swipe3_down");
    }

    @Test
    public void threeFingersSidewaysWalkThroughTheWindows() {
        three();
        move3(2.9, 0);
        assertSaid();
        move3(0.1, 0);
        assertSaid("switcher start 0");
        move3(6.9, 0);
        assertSaid();
        move3(0.1, 0);
        assertSaid("switcher step 1");
        move3(-14, 0);
        assertSaid("switcher step -1", "switcher step -1");
        up(1);
        assertSaid("switcher end 0", "end");
        upAll();
        assertSaid();
        assertNames("switch");
    }

    @Test
    public void aSlantedStartWaitsUntilItIsClear() {
        three();
        move3(3.2, 3);
        assertSaid();
        move3(0, 2);
        assertSaid("swipe 3 down");
    }

    @Test
    public void atTheEdgeTheWindowsGoOnUntilTheFingersTurnBack() {
        three();   // the leftmost at 15 mm
        move3(-3, 0);
        move3(-6, 0);
        assertSaid("switcher start 0");
        rest(349);
        assertSaid();
        rest(1);
        assertSaid("switcher step -1");
        rest(560);
        assertSaid("switcher step -1", "switcher step -1");
        move3(0.5, 0);   // it trembles
        rest(280);
        assertSaid("switcher step -1");
        move3(1, 0);
        rest(2000);
        assertSaid();
        move3(7, 0);
        assertSaid("switcher step 1");
        upAll();
        assertSaid("switcher end 0", "end");
        rest(2000);
        assertSaid();
    }

    @Test
    public void awayFromTheEdgeNothingGoesOnByItself() {
        three();
        move3(-4, 0);
        said.clear();
        rest(3000);
        assertSaid();
    }

    @Test
    public void threeFingersTapWhatTheSettingSays() {
        three();
        upAll();
        assertSaid("press middle", "release middle", "end");
        settings("off", "search", true, false);
        three();
        upAll();
        assertSaid("key win s", "end");
        settings("off", "none", true, false);
        three();
        upAll();
        assertSaid("end");
    }

    @Test
    public void fourFingersSwipeEveryWayAndTap() {
        four();
        move4(-5, 0);
        assertSaid("swipe 4 left");
        upAll();
        said.clear();
        four();
        move4(5, 0);
        assertSaid("swipe 4 right");
        upAll();
        said.clear();
        four();
        move4(0, 5);
        assertSaid("swipe 4 down");
        upAll();
        said.clear();
        four();
        move4(0, -5);
        assertSaid("swipe 4 up");
        upAll();
        said.clear();
        four();
        upAll();
        assertSaid("tapFour", "end");
        assertNames("swipe4_left", "swipe4_right", "swipe4_down", "swipe4_up", "tap4");
    }

    @Test
    public void aFourthFingerAfter100MillisecondsIsIgnored() {
        three();
        rest(101);
        down(3, 60, 60);
        assertEquals(State.THREE, machine.state());
    }

    @Test
    public void aFifthFingerEndsEverything() {
        dragging();
        said.clear();
        for (int id = 1; id <= 4; id++) down(id, 10 * id, 100);
        assertSaid("release left", "end");
        assertEquals(State.DEAD, machine.state());
        upAll();
        assertEquals(State.IDLE, machine.state());
    }

    // --- palm, strip, button, cancel ---

    @Test
    public void aPalmAloneMakesThePadDeafUntilItLifts() {
        machine.down(0, 30, 60, 15.1, now);
        assertEquals(State.DEAD, machine.state());
        tap(1, 40, 60, 60);
        said.remove("end");
        assertSaid();
        up(0);
        assertEquals(State.IDLE, machine.state());
        machine.down(0, 30, 60, 15, now);
        assertEquals(State.ONE, machine.state());
    }

    @Test
    public void aFingerThatGrowsIntoAPalmReleasesTheButton() {
        dragging();
        said.clear();
        now += 8;
        machine.move(0, 40, 60, 16);
        assertSaid("release left", "end");
        assertEquals(State.DEAD, machine.state());
    }

    @Test
    public void aPalmBesideAFingerDoesNotCount() {
        down(0, 30, 60);
        machine.down(1, 50, 120, 20, now);
        assertEquals(State.ONE, machine.state());
        move(0, 32, 60);
        move(0, 33, 60);
        assertSaid("pointer 1.00 0.00");
    }

    @Test
    public void aSecondFingerThatTurnsOutToBeAPalmGivesThePointerBack() {
        down(0, 30, 60);
        down(1, 50, 120);
        said.clear();
        now += 8;
        machine.move(1, 50, 120, 18);
        machine.moved(now);
        assertEquals(State.MOVE, machine.state());
        assertSaid("end");
        move(0, 31, 60);
        assertSaid("pointer 1.00 0.00");
        up(0);
        assertSaid("end");
    }

    @Test
    public void theStripScrollsWithOneFingerAndStillTaps() {
        settings("right", "middle", true, false);
        down(0, 59, 60);
        move(0, 59, 62);
        move(0, 59, 65);
        assertSaid("scroll 0.00 3.00");
        down(1, 40, 60);
        assertSaid("end");
        assertEquals(State.TWO, machine.state());
        upAll();
        said.clear();
        tap(0, 59, 60, 60);
        assertEquals(State.TAP_HELD, machine.state());
        machine.cancel();
        settings("left", "middle", true, false);
        said.clear();
        down(0, 59, 60);
        move(0, 59, 62);
        assertEquals(State.MOVE, machine.state());
        machine.cancel();
        upAll();
        down(0, 11, 60);
        move(0, 11, 62);
        assertEquals(State.SCROLL, machine.state());
    }

    @Test
    public void aRestingFingerOnAButtonPressesItAndASlideMovesThePointer() {
        down(0, 55, 135);
        rest(900);
        move(0, 57.9, 135);
        up(0);
        assertSaid("button keyboard", "end");
        down(0, 55, 135);
        move(0, 58.1, 135);
        move(0, 59.1, 135);
        up(0);
        assertSaid("pointer 1.00 0.00", "end");
        assertNames("button", "move");
    }

    @Test
    public void theKeyboardButtonRightAfterATapIsNoDoubleClick() {
        tap(0, 30, 60, 60);
        said.clear();
        rest(100);
        tap(0, 55, 135, 60);
        assertSaid("release left", "end", "button keyboard", "end");
    }

    @Test
    public void cancelReleasesWhateverIsHeld() {
        dragging();
        said.clear();
        machine.cancel();
        assertSaid("release left", "end");
        assertEquals(State.DEAD, machine.state());
        move(0, 60, 60);
        up(0);
        assertSaid();
        assertEquals(State.IDLE, machine.state());
        three();
        move3(8, 0);
        said.clear();
        machine.cancel();
        assertSaid("switcher cancel 0", "end");
    }

    @Test
    public void afterForgetTheNextFingerIsTheFirst() {
        dragging();
        said.clear();
        machine.forget();
        assertSaid("release left", "end");
        assertEquals(State.IDLE, machine.state());
        tap(0, 30, 60, 60);
        machine.forget();
        assertEquals("no finger, nothing to forget", State.TAP_HELD, machine.state());
    }

    @Test
    public void settingsWaitForTheNextGesture() {
        down(0, 30, 60);
        settings("off", "middle", false, false);
        rest(60);
        up(0);
        assertEquals("the old setting still held", State.TAP_HELD, machine.state());
        rest(180);
        settings("off", "middle", false, false);
        tap(0, 30, 60, 60);
        assertEquals(State.IDLE, machine.state());
    }

    /** Fingers without any sense, many hands at once: no button may stay down and none may be pressed twice. */
    @Test
    public void nothingStaysPressedAfterRandomFingers() {
        for (int seed = 0; seed < 20; seed++) {
            Random random = new Random(seed);
            String strip = random.nextBoolean() ? "right" : "off";
            machine.configure(new Config(70, 150, new Button[] {KEYBOARD}, strip, "middle", random.nextInt(4) > 0,
                random.nextInt(4) == 0, random.nextBoolean(), null));
            boolean[] on = new boolean[12];
            double[] x = new double[on.length];
            double[] y = new double[on.length];
            int extra = -1;
            for (int event = 0; event < 20_000; event++) {
                now += random.nextInt(20) == 0 ? random.nextInt(500) : random.nextInt(12);
                int id = extra >= 0 && random.nextInt(3) == 0
                    ? extra
                    : random.nextInt(random.nextInt(9) == 0 ? on.length : 2);
                double size = random.nextInt(200) == 0 ? 20 : SMALL;
                int what = random.nextInt(100);
                if (what < 12) {
                    if (on[id]) {
                        machine.up(id, now);
                    } else {
                        x[id] = random.nextDouble() * 70;
                        y[id] = random.nextDouble() * 150;
                        machine.down(id, x[id], y[id], size, now);
                    }
                    on[id] = !on[id];
                    if (id > 1) extra = on[id] ? id : -1;   // the third and further fingers do not stay long
                } else if (what < 98) {
                    double reach = random.nextInt(30) == 0 ? 20 : 0.2;
                    for (int finger = 0; finger < on.length; finger++) {
                        if (!on[finger]) continue;
                        x[finger] += random.nextGaussian() * reach;
                        y[finger] += random.nextGaussian() * reach;
                        machine.move(finger, x[finger], y[finger], size);
                    }
                    machine.moved(now);
                } else if (what < 99) {
                    machine.cancel();
                } else {
                    machine.tick(now);
                }
                State state = machine.state();
                if (state == State.IDLE || state == State.DEAD) assertEquals("held in " + state, 0, recorder.held);
                assertTrue("a lens in " + state, !recorder.looking || state == State.ONE || state == State.MOVE);
            }
            for (int id = 0; id < on.length; id++) {
                if (on[id]) machine.up(id, now);
            }
            machine.cancel();
            assertEquals(State.IDLE, machine.state());
            assertEquals(0, recorder.held);
            assertEquals(recorder.presses, recorder.releases);
            assertEquals(recorder.switches, recorder.switchEnds);
            said.clear();
        }
        assertTrue("the fingers did click: " + recorder.presses, recorder.presses > 500);
        assertTrue("and switch: " + recorder.switches, recorder.switches > 5);
    }

    // --- speed ---

    @Test
    public void theCurveIsFlatSmoothAndFlat() {
        assertEquals(0.75, Ballistics.curve(0), 0);
        assertEquals(0.75, Ballistics.curve(25), 0);
        assertEquals(1.675, Ballistics.curve(187.5), 1e-9);
        assertEquals(2.6, Ballistics.curve(350), 1e-9);
        assertEquals(2.6, Ballistics.curve(5_000), 0);
        for (double v = 0; v < 400; v++) {
            double step = Ballistics.curve(v + 1) - Ballistics.curve(v);
            assertTrue("jump at " + v, step >= 0 && step < 0.01);
        }
    }

    @Test
    public void theFirstSampleCounts35PercentAndAnotherGestureStartsAgain() {
        Ballistics speed = new Ballistics();
        speed.apply(4, 0, 8);   // 500 mm/s, of which 175 count
        assertEquals(4 * Ballistics.curve(175), speed.x, 1e-9);
        double first = speed.x;
        speed.apply(4, 0, 8);
        assertTrue(speed.x > first);
        speed.reset();
        speed.apply(4, 0, 8);
        assertEquals(first, speed.x, 1e-9);
    }

    @Test
    public void twoSamplesAtTheSameTimeAreNotInfinitelyFast() {
        Ballistics speed = new Ballistics();
        speed.apply(0.1, 0, 0);
        assertEquals(0.1 * 0.75, speed.x, 1e-9);
    }

    @Test
    public void theSettingsScaleAndTurnTheCurveOff() {
        Ballistics speed = new Ballistics();
        speed.linear = true;
        speed.pointerSpeed = 2.5;
        speed.apply(4, -2, 8);
        assertEquals(10, speed.x, 1e-9);
        assertEquals(-5, speed.y, 1e-9);
    }

    /** One way of the finger, seen by a 120 Hz and by a 240 Hz panel: the pointer ends within 3% of the same place. */
    @Test
    public void phonesWithDifferentPanelsMoveThePointerAlike() {
        assertEquals(1, way(240) / way(120), 0.03);
    }

    private static double way(int hertz) {
        Ballistics speed = new Ballistics();
        double sum = 0;
        double before = 0;
        double clock = 0;
        for (int i = 1; i <= hertz * 0.4; i++) {   // 40 mm in 0.4 s, slow at both ends
            double t = i / (hertz * 0.4);
            double at = 40 * t * t * (3 - 2 * t);
            double next = i * 1000.0 / hertz;
            speed.apply(at - before, 0, Math.round(next) - Math.round(clock));
            sum += speed.x;
            before = at;
            clock = next;
        }
        return sum;
    }

    // --- fingers ---

    private double[] at3;

    private void down(int id, double x, double y) {
        machine.down(id, x, y, SMALL, now);
    }

    private void move(int id, double x, double y) {
        now += 8;
        machine.move(id, x, y, SMALL);
        machine.moved(now);
    }

    private void move2(double x0, double y0, double x1, double y1) {
        now += 8;
        machine.move(0, x0, y0, SMALL);
        machine.move(1, x1, y1, SMALL);
        machine.moved(now);
    }

    private void up(int id) {
        machine.up(id, now);
    }

    private void upAll() {
        for (int id = 0; id < 5; id++) up(id);
    }

    private void tap(int id, double x, double y, long ms) {
        down(id, x, y);
        rest(ms);
        up(id);
    }

    private void dragging() {
        tap(0, 30, 60, 60);
        rest(100);
        down(0, 30, 60);
        move(0, 31, 60);
        assertEquals(State.DRAG, machine.state());
        move(0, 36, 60);
    }

    private void three() {
        land(3);
        assertEquals(State.THREE, machine.state());
    }

    private void four() {
        land(4);
        assertEquals(State.FOUR, machine.state());
    }

    private void land(int fingers) {
        for (int id = 0; id < fingers; id++) {
            down(id, 15 + 12 * id, 80);
            now += 10;
        }
        at3 = new double[] {0, 80};
        said.clear();
    }

    private void move3(double dx, double dy) {
        slide(3, dx, dy);
    }

    private void move4(double dx, double dy) {
        slide(4, dx, dy);
    }

    private void slide(int fingers, double dx, double dy) {
        at3[0] += dx;
        at3[1] += dy;
        now += 8;
        for (int id = 0; id < fingers; id++) machine.move(id, 15 + 12 * id + at3[0], at3[1], SMALL);
        machine.moved(now);
    }

    /** Lets time pass and calls tick exactly when the machine asked for it. */
    private void rest(long ms) {
        long end = now + ms;
        for (long next = machine.nextDeadline(); next != -1 && next <= end; next = machine.nextDeadline()) {
            now = Math.max(now, next);
            machine.tick(now);
        }
        now = end;
    }

    private void assertSaid(String... expected) {
        assertEquals(List.of(expected), said);
        said.clear();
    }

    private void assertNames(String... expected) {
        assertEquals(List.of(expected), names);
    }

    private final class Recorder implements GestureMachine.Sink {
        int held;
        int presses;
        int releases;
        int switches;
        int switchEnds;
        boolean looking;

        @Override
        public void pointer(double dx, double dy, long dt) {
            say("pointer %.2f %.2f", dx, dy);
        }

        double sumX() {
            return said.stream().mapToDouble(line -> Double.parseDouble(line.split(" ")[1])).sum();
        }

        @Override
        public void rewind() {
            say("rewind");
        }

        @Override
        public void scroll(double dx, double dy) {
            say("scroll %.2f %.2f", dx, dy);
        }

        @Override
        public void pinch(double ratio) {
            say("pinch %.3f", ratio);
        }

        @Override
        public void press(String button, boolean down) {
            held += down ? 1 : -1;
            assertTrue("pressed twice or released twice", held == 0 || held == 1);
            if (down) presses++;
            else releases++;
            say(down ? "press %s" : "release %s", button);
        }

        @Override
        public void end() {
            say("end");
        }

        @Override
        public void swipe(int fingers, String direction) {
            say("swipe %d %s", fingers, direction);
        }

        @Override
        public void switcher(String phase, int step) {
            if (phase.equals("start")) switches++;
            else if (!phase.equals("step")) switchEnds++;
            say("switcher %s %d", phase, step);
        }

        @Override
        public void tapFour() {
            say("tapFour");
        }

        @Override
        public void key(String key, String modifier) {
            say("key %s %s", modifier, key);
        }

        @Override
        public void button(String id) {
            say("button %s", id);
        }

        @Override
        public void lens(boolean open) {
            assertTrue("opened twice or closed twice", open != looking);
            looking = open;
            say(open ? "lens on" : "lens off");
        }

        @Override
        public void haptic(String kind) {}

        @Override
        public void gesture(String name) {
            names.add(name);
        }

        private void say(String format, Object... values) {
            said.add(String.format(Locale.ROOT, format, values).replace("-0.00", "0.00"));
        }
    }
}
