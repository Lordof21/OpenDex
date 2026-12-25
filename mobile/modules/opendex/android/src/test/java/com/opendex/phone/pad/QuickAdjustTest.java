package com.opendex.phone.pad;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import com.opendex.phone.pad.GestureMachine.Button;
import com.opendex.phone.pad.GestureMachine.Config;
import com.opendex.phone.pad.GestureMachine.State;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

/** Fingers on a pad of 70 by 150 millimetres while quick adjust is open: what the PC and the readout are told. */
public class QuickAdjustTest {
    private static final double SMALL = 9;
    private static final long STEP_MS = 8;
    private static final String VOLUME = target("volume", "'level':40");
    private static final String VIDEO = target("video", "'pos':600000,'len':3600000");

    private final List<JSONObject> sent = new ArrayList<>();
    private final List<Long> sentAt = new ArrayList<>();
    private final List<JSONObject> asked = new ArrayList<>();
    private final List<String> told = new ArrayList<>();
    private final List<String> names = new ArrayList<>();
    private final List<String> others = new ArrayList<>();
    private QuickAdjust quick;
    private GestureMachine machine;
    private double value;
    private long now;
    private double x;
    private double y;

    private static String target(String kind, String more) {
        return ("{'kind':'" + kind + "','src':'a'," + more + ",'source':1,'rows':{'left':3,'right':50,'at':[14,21,22,38,39,46]},'floor':146}").replace('\'', '"');
    }

    @Before
    public void aPad() throws JSONException {
        quick = new QuickAdjust(new QuickAdjust.Out() {
            @Override
            public void send(JSONObject message) {
                sent.add(message);
                sentAt.add(now);
            }

            @Override
            public void ask(JSONObject message) {
                asked.add(message);
            }

            @Override
            public void told(String phase, QuickAdjustMath now) {
                if (!phase.equals("move")) told.add(phase);
                value = now.value;
                assertNotNull("the screen asks for it each time", now.kind());
            }

            @Override
            public void gesture(String name) {
                if (!names.contains(name)) names.add(name);
            }
        }, kind -> { });
        // What a finger means outside of quick adjust is of no interest here, only that it means something.
        machine = new GestureMachine((GestureMachine.Sink) Proxy.newProxyInstance(
            getClass().getClassLoader(), new Class<?>[] {GestureMachine.Sink.class}, (proxy, method, values) -> {
                others.add(method.getName());
                return null;
            }));
        now = 10_000;
    }

    private void open(String json) throws JSONException {
        quick.setTarget(json, now, 1);
        machine.configure(
            new Config(70, 150, new Button[0], "off", "middle", true, false, true, quick.forGesture(70, 150)));
    }

    private void land(double x, double y) {
        this.x = x;
        this.y = y;
        machine.down(0, x - 8, y, SMALL, now);
        now += 20;
        machine.down(1, x + 8, y, SMALL, now);
        others.clear();
    }

    /** Both fingers, in as many samples as the panel takes in that time. */
    private void go(double dx, double dy, long ms) {
        long samples = ms / STEP_MS;
        for (long i = 0; i < samples; i++) {
            x += dx / samples;
            y += dy / samples;
            rest(STEP_MS);
            machine.move(0, x - 8, y, SMALL);
            machine.move(1, x + 8, y, SMALL);
            machine.moved(now);
        }
    }

    private void rest(long ms) {
        long end = now + ms;
        for (long next = machine.nextDeadline(); next != -1 && next <= end; next = machine.nextDeadline()) {
            now = Math.max(now, next);
            machine.tick(now);
        }
        now = end;
    }

    private void lift() {
        machine.up(0, now);
        machine.up(1, now);
    }

    @Test
    public void aLevelLeavesAtMost20TimesASecondAndTheLastOneIsFinal() throws JSONException {
        open(VOLUME);
        land(35, 120);
        go(0, -36, 1_000);
        lift();
        assertTrue("sent " + sent.size(), sent.size() > 10 && sent.size() <= 21);
        for (int i = 1; i < sent.size() - 1; i++) {
            assertTrue(sentAt.get(i) - sentAt.get(i - 1) >= QuickAdjust.SEND_MS);
        }
        JSONObject last = sent.get(sent.size() - 1);
        assertEquals("volume", last.getString("t"));
        assertEquals("a", last.getString("src"));
        assertEquals(88, last.getInt("level"));
        assertTrue(last.getBoolean("final"));
        long finals = sent.stream().filter(one -> one.optBoolean("final")).count();
        assertEquals(1, finals);
        assertEquals(List.of("start", "end"), told);
        assertEquals(List.of("adjust_volume"), names);
        assertTrue(others.stream().noneMatch(name -> name.equals("scroll") || name.equals("press")));
    }

    @Test
    public void whereTheFingersStopIsHeardBeforeTheyLift() throws JSONException {
        open(VOLUME);
        land(35, 120);
        go(0, -3, 16);
        int level = sent.get(sent.size() - 1).getInt("level");
        go(0, -3, 16);
        rest(QuickAdjust.SEND_MS);
        assertTrue(sent.get(sent.size() - 1).getInt("level") > level);
        assertEquals("the readout says the same", value, sent.get(sent.size() - 1).getInt("level"), 0);
        assertEquals(-1, machine.nextDeadline());
    }

    @Test
    public void aVideoMovesOnceWhenAFingerLifts() throws JSONException {
        open(VIDEO);
        land(20, 100);
        go(30, 0, 400);
        assertTrue(asked.isEmpty() && sent.isEmpty());
        lift();
        assertEquals(1, asked.size());
        assertEquals("seek", asked.get(0).getString("t"));
        assertEquals(Math.round(value), asked.get(0).getLong("to"));
        assertTrue(value > 600_000);
        assertEquals(List.of("start", "end"), told);
    }

    @Test
    public void onTheWayOutNothingIsAsked() throws JSONException {
        open(VIDEO);
        land(20, 90);
        go(14, 0, 200);
        go(0, 52, 300);
        lift();
        assertTrue(asked.isEmpty());
        assertEquals(List.of("start", "cancel_in", "nothing"), told);
        assertTrue(names.contains("adjust_cancel"));
    }

    @Test
    public void aPlayerWithoutAPlaceGetsSteps() throws JSONException {
        open(target("arrows", "'pos':-1"));
        land(20, 100);
        go(-16, 0, 400);
        lift();
        assertEquals(-3, asked.get(0).getInt("n"));
    }

    @Test
    public void aFingerOnTheListChoosesAndDoesNotClick() throws JSONException {
        open(VOLUME);
        machine.down(0, 40, 30, SMALL, now);
        others.clear();
        now += STEP_MS;
        machine.move(0, 40, 41, SMALL);
        machine.moved(now);
        machine.up(0, now);
        assertEquals(List.of("source_open", "source", "source_end"), told);
        assertEquals(List.of("adjust_source"), names);
        assertEquals(List.of("end"), others);
        assertEquals(State.IDLE, machine.state());
    }

    @Test
    public void aFingerThatRestsGoesThroughTheListAndATapTakesOne() throws JSONException {
        open(VOLUME);
        machine.down(0, 20, 30, SMALL, now);
        rest(QuickAdjust.LIST_MS - 1);
        assertTrue(told.isEmpty());
        rest(1);
        assertEquals(List.of("source_open"), told);
        machine.forget();
        machine.down(0, 20, 30, SMALL, now);
        rest(100);
        machine.up(0, now);
        assertEquals(List.of("source_open", "source_cancel", "source_tap"), told);
        assertTrue(names.isEmpty());
    }

    @Test
    public void oneFingerAdjustsToo() throws JSONException {
        open(VOLUME);
        machine.down(0, 35, 120, SMALL, now);
        for (int y = 119; y >= 100; y--) {
            rest(STEP_MS);
            machine.move(0, 35, y, SMALL);
            machine.moved(now);
        }
        machine.up(0, now);
        assertEquals(List.of("start", "end"), told);
        assertTrue(sent.get(sent.size() - 1).getInt("level") > 50);
        assertTrue(others.stream().noneMatch(name -> name.equals("pointer") || name.equals("press")));
    }

    @Test
    public void fromTheSideInwardsIsBack() throws JSONException {
        for (int from : new int[] {1, 69}) {
            told.clear();
            others.clear();
            open(VOLUME);
            machine.down(0, from, 100, SMALL, now);
            for (int way = 1; way <= 12; way++) {
                rest(STEP_MS);
                machine.move(0, from == 1 ? from + way : from - way, 100, SMALL);
                machine.moved(now);
            }
            machine.up(0, now);
            assertEquals(1, others.stream().filter("gesture"::equals).count());
            assertTrue(told.isEmpty() && sent.isEmpty());
            assertEquals(State.IDLE, machine.state());
        }
    }

    @Test
    public void aTapClosesAndDoesNotClick() throws JSONException {
        open(VOLUME);
        machine.down(0, 35, 100, SMALL, now);
        rest(60);
        machine.move(0, 35, 101.5, SMALL);
        machine.moved(now);
        machine.up(0, now);
        assertTrue(told.isEmpty());
        assertTrue(others.contains("gesture"));
        assertTrue(others.stream().noneMatch(name -> name.equals("pointer") || name.equals("press")));
        assertEquals(State.IDLE, machine.state());
    }

    @Test
    public void tooFarUpItOnlySaysSo() throws JSONException {
        open(VOLUME);
        land(35, 30);
        go(0, 20, 200);
        lift();
        assertEquals(List.of("refused"), told);
        assertTrue(sent.isEmpty());
    }

    @Test
    public void whatWasHeardIsKeptWhenTheTouchIsTakenAway() throws JSONException {
        open(VOLUME);
        land(35, 120);
        go(0, -9, 200);
        machine.forget();
        assertTrue(sent.get(sent.size() - 1).getBoolean("final"));
        open(VIDEO);
        land(20, 100);
        go(30, 0, 400);
        machine.forget();
        assertTrue(asked.isEmpty());
        assertEquals(List.of("start", "end", "start", "nothing"), told);
    }

    @Test
    public void anotherTargetWaitsForTheNextGesture() throws JSONException {
        open(VOLUME);
        land(35, 120);
        quick.setTarget(target("volume", "'level':10"), now, 1);
        go(0, -3, 100);
        lift();
        assertEquals(44, sent.get(sent.size() - 1).getInt("level"));
    }

    @Test
    public void closedTwoFingersScroll() throws JSONException {
        open(VOLUME);
        open("");
        land(35, 100);
        go(0, 10, 200);
        lift();
        assertTrue(others.contains("scroll"));
        assertTrue(told.isEmpty());
    }

    @Test
    public void aThirdFingerDoesNotDisturb() throws JSONException {
        open(VOLUME);
        land(35, 120);
        machine.down(2, 60, 100, SMALL, now);
        go(0, -15, 300);
        machine.up(2, now);
        lift();
        assertEquals(60, sent.get(sent.size() - 1).getInt("level"));
    }
}
