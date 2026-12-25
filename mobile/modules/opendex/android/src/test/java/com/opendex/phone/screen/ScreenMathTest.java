package com.opendex.phone.screen;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.opendex.phone.link.Wire.VideoHeader;
import com.opendex.phone.screen.VideoFeed.Verdict;
import java.util.Arrays;
import org.junit.Test;

/** A phone of 1080 by 2400 pixels, and a PC's screen of 1920 by 1080. */
public class ScreenMathTest {
    private static final int WIDTH = 1080;
    private static final int HEIGHT = 2400;
    private static final double NEAR = 0.01;

    private final VideoFeed feed = new VideoFeed(7);
    private final PicturePlace place = new PicturePlace();
    private final TouchMapper fingers = new TouchMapper(place);
    private long now = 10_000;

    private Verdict frame(long view, long number, boolean isKey) {
        return feed.onFrame(new VideoHeader(view, number, 0, isKey, 0, 0, 0, 0), now);
    }

    private void upright() {
        place.fit(WIDTH, HEIGHT, 1920, 1080);
    }

    private void sideways() {
        place.fit(HEIGHT, WIDTH, 1920, 1080);
    }

    // --- frames ---

    @Test
    public void framesInARowAreDecoded() {
        assertEquals(Verdict.DECODE, frame(7, 1, true));
        assertEquals(Verdict.DECODE, frame(7, 2, false));
        assertEquals(Verdict.DECODE, frame(7, 3, false));
    }

    @Test
    public void withoutAKeyFrameNothingBegins() {
        assertEquals(Verdict.ASK_KEY, frame(7, 5, false));
        assertEquals(Verdict.DROP, frame(7, 6, false));
        assertEquals(Verdict.DECODE, frame(7, 7, true));
        assertEquals(Verdict.DECODE, frame(7, 8, false));
    }

    @Test
    public void afterAGapOnlyAKeyFrameHelps() {
        frame(7, 1, true);
        assertEquals(Verdict.ASK_KEY, frame(7, 3, false));
        assertEquals("it follows, but on one that was dropped", Verdict.DROP, frame(7, 4, false));
        assertEquals(Verdict.DECODE, frame(7, 5, true));
    }

    @Test
    public void theQuestionIsAskedAgainWhenNobodyAnswers() {
        frame(7, 1, true);
        frame(7, 3, false);
        now += VideoFeed.REPEAT_MS - 1;
        assertEquals(Verdict.DROP, frame(7, 4, false));
        now += 1;
        assertEquals(Verdict.ASK_KEY, frame(7, 5, false));
        assertEquals(Verdict.DROP, frame(7, 6, false));
    }

    @Test
    public void aFrameThatTheDecoderHadNoRoomForIsAGap() {
        frame(7, 1, true);
        assertTrue(feed.gap(now));
        assertFalse("asked already", feed.gap(now));
        assertEquals(Verdict.DROP, frame(7, 2, false));
        frame(7, 3, true);
        assertTrue("answered, so this is a new one", feed.gap(now));
    }

    @Test
    public void aNewDecoderBeginsWithAKeyFrame() {
        frame(7, 1, true);
        feed.gap(now);
        feed.startOver();
        assertTrue("at once, whatever was asked for the last one", feed.gap(now));
        assertEquals(Verdict.DROP, frame(7, 2, false));
    }

    @Test
    public void aFrameOfAnotherPictureIsNotCounted() {
        frame(7, 1, true);
        assertEquals(Verdict.DROP, frame(6, 9, true));
        assertEquals(Verdict.DECODE, frame(7, 2, false));
    }

    @Test
    public void numbersStartOver() {
        frame(7, 0xFFFFFFFFL, true);
        assertEquals(Verdict.DECODE, frame(7, 0, false));
    }

    // --- where the picture lies ---

    private void assertPlace(double left, double top, double width, double height) {
        assertArrayEquals(new double[] {left, top, width, height},
            new double[] {place.left(), place.top(), place.width(), place.height()}, NEAR);
    }

    @Test
    public void onAPhoneThatStandsItIsAtTheTop() {
        upright();
        assertPlace(0, 0, 1080, 607.5);
    }

    @Test
    public void onItsSideItIsInTheMiddle() {
        sideways();
        assertPlace(240, 0, 1920, 1080);
        place.fit(HEIGHT, WIDTH, 2400, 600);
        assertPlace(0, 240, 2400, 600);
    }

    @Test
    public void aWindowInThePhonesShapeFillsIt() {
        place.fit(WIDTH, HEIGHT, WIDTH, HEIGHT);
        assertPlace(0, 0, WIDTH, HEIGHT);
    }

    @Test
    public void enlargingKeepsThePointerWhereItIs() {
        upright();
        place.zoomBy(2, 0.5, 0.5);
        assertPlace(-540, 0, 2160, 1215);
        double pointer = place.left() + 0.5 * place.width();
        assertEquals("sideways it stays, upwards there is room to show all", 540, pointer, NEAR);
    }

    @Test
    public void itHasALimitBothWays() {
        sideways();
        place.zoomBy(100, 0.5, 0.5);
        assertEquals(PicturePlace.MOST, place.scale(), NEAR);
        place.zoomBy(0.001, 0.2, 0.9);
        assertPlace(240, 0, 1920, 1080);
    }

    @Test
    public void inALensThePointerIsInTheMiddleAlsoAtTheBorder() {
        place.setLens(true);
        place.fit(960, 960, 1920, 1080);
        assertEquals("two dots of glass for one of the picture", 2 * 1920, place.width(), NEAR);
        for (double[] at : new double[][] {{0.5, 0.5}, {0, 0}, {1, 1}}) {
            place.follow(at[0], at[1]);
            assertEquals(480, place.left() + at[0] * place.width(), NEAR);
            assertEquals(480, place.top() + at[1] * place.height(), NEAR);
        }
        place.fit(960, 960, 3840, 2160);
        assertEquals(2 * 3840, place.width(), NEAR);
    }

    @Test
    public void thePictureMovesOnlyWhenThePointerNearsTheBorder() {
        sideways();
        place.zoomBy(2, 0.5, 0.5);
        double left = place.left();
        place.follow(0.55, 0.5);
        assertEquals(left, place.left(), NEAR);
        place.follow(0.8, 0.5);
        assertTrue(place.left() < left);
        assertEquals("15% of the glass is left beside it", HEIGHT * 0.85, place.left() + 0.8 * place.width(), NEAR);
    }

    @Test
    public void thereIsNeverAGapAtTheBorder() {
        sideways();
        place.zoomBy(3, 0.5, 0.5);
        place.follow(0, 0);
        assertEquals(0, place.left(), NEAR);
        assertEquals(0, place.top(), NEAR);
        place.follow(1, 1);
        assertEquals(HEIGHT, place.left() + place.width(), NEAR);
        assertEquals(WIDTH, place.top() + place.height(), NEAR);
    }

    @Test
    public void theEnlargementOutlivesATurn() {
        upright();
        place.zoomBy(2, 0.5, 0.5);
        sideways();
        assertEquals(2, place.scale(), NEAR);
        assertEquals(3840, place.width(), NEAR);
        assertTrue(place.left() <= 0 && place.left() + place.width() >= HEIGHT);
    }

    // --- fingers ---

    /** What the PC is told now: {@code id:phase:x:y} for each finger, the places in percent. */
    private String told() {
        fingers.next();
        String[] each = new String[fingers.count];
        Arrays.setAll(each, i -> fingers.ids[i] + ":" + fingers.phases[i] + ":" + Math.round(fingers.xs[i] / 655.35)
            + ":" + Math.round(fingers.ys[i] / 655.35));
        return String.join(" ", each);
    }

    @Test
    public void theFourCornersAreTheCornersOfThePc() {
        sideways();
        double[][] corners = {
            {240, 0, 0, 0}, {2160, 0, 65_535, 0}, {240, 1080, 0, 65_535}, {2160, 1080, 65_535, 65_535}};
        for (double[] corner : corners) {
            assertTrue(fingers.down(1, corner[0], corner[1]));
            fingers.next();
            assertEquals(corner[2], fingers.xs[0], 0);
            assertEquals(corner[3], fingers.ys[0], 0);
            fingers.cancel();
            fingers.next();
        }
    }

    @Test
    public void aFingerBesideThePictureDoesNotCount() {
        upright();
        assertFalse(fingers.down(1, 500, 700));
        fingers.move(1, 500, 100);
        assertFalse(fingers.up(1));
        assertEquals("", told());
    }

    @Test
    public void oneThatSlidesOutStaysAtTheBorder() {
        upright();
        assertTrue(fingers.down(1, 540, 300));
        assertEquals("0:0:50:49", told());
        fingers.move(1, 540, 2_000);
        assertEquals("0:1:50:100", told());
        assertTrue(fingers.isMove());
        assertTrue(fingers.up(1));
        assertEquals("0:2:50:100", told());
        assertFalse(fingers.isMove());
        assertFalse(fingers.isTouched());
    }

    @Test
    public void onAnEnlargedPictureItLandsWhereItIsSeen() {
        sideways();
        place.zoomBy(2, 0.5, 0.5);
        assertTrue(fingers.down(1, HEIGHT / 2.0, WIDTH / 2.0));
        assertEquals("0:0:50:50", told());
        fingers.move(1, HEIGHT / 2.0 + 384, WIDTH / 2.0);
        assertEquals("0:1:60:50", told());
    }

    @Test
    public void tenFingersAndNoMore() {
        upright();
        for (int finger = 0; finger < 10; finger++) assertTrue(fingers.down(20 + finger, 100 * finger, 100));
        assertFalse(fingers.down(40, 500, 100));
        fingers.next();
        assertEquals(10, fingers.count);
        assertArrayEquals(new int[] {0, 1, 2, 3, 4, 5, 6, 7, 8, 9}, fingers.ids);
    }

    @Test
    public void aNumberRestsForAFrameBeforeAnotherFingerGetsIt() {
        upright();
        fingers.down(1, 108, 60.75);
        fingers.down(2, 216, 60.75);
        told();
        fingers.up(1);
        assertEquals("0:2:10:10 1:1:20:10", told());
        fingers.down(3, 324, 60.75);
        assertEquals("1:1:20:10 2:0:30:10", told());
        fingers.down(4, 432, 60.75);
        assertEquals("0:0:40:10 1:1:20:10 2:1:30:10", told());
    }

    @Test
    public void callingOffForgetsAllOfThem() {
        upright();
        fingers.down(1, 108, 60.75);
        fingers.down(2, 216, 60.75);
        told();
        assertTrue(fingers.cancel());
        assertEquals("0:3:10:10 1:3:20:10", told());
        assertFalse(fingers.cancel());
        assertFalse("it is still on the glass, but has to land anew", fingers.up(2));
    }

    @Test
    public void withoutAPictureNothingCanBeTouched() {
        assertFalse(fingers.down(1, 0, 0));
        assertFalse(place.isKnown());
    }
}
