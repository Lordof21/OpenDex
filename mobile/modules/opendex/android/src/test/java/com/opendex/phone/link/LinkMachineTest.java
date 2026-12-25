package com.opendex.phone.link;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.opendex.phone.link.LinkMachine.Effect;
import com.opendex.phone.link.LinkMachine.Event;
import com.opendex.phone.link.LinkMachine.State;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.Map;
import java.util.Set;
import org.junit.Test;

/** Every row of the connection's table, and every event in every state that has no row. */
public class LinkMachineTest {
    private LinkMachine machine = new LinkMachine(true);

    /** What each state answers; an event that is missing here changes nothing. */
    private static final Map<State, Map<Event, State>> TABLE = new EnumMap<>(State.class);

    private static void row(State from, Object... to) {
        Map<Event, State> row = new EnumMap<>(Event.class);
        for (int i = 0; i < to.length; i += 2) row.put((Event) to[i], (State) to[i + 1]);
        TABLE.put(from, row);
    }

    static {
        row(State.UNPAIRED, Event.PAIRED, State.CONNECTING);   // the app is in front in this test
        row(State.IDLE, Event.FOREGROUND, State.CONNECTING, Event.UNPAIRED, State.UNPAIRED);
        row(State.CONNECTING, Event.READY, State.CONNECTED, Event.FAILED, State.WAITING, Event.REFUSED, State.WAITING,
            Event.BACKGROUND, State.IDLE, Event.UNPAIRED, State.UNPAIRED);
        row(State.CONNECTED, Event.LOST, State.GRACE, Event.BYE, State.WAITING,
            Event.BACKGROUND, State.IDLE, Event.UNPAIRED, State.UNPAIRED);
        row(State.GRACE, Event.READY, State.CONNECTED, Event.GRACE_OVER, State.RECONNECTING,
            Event.REFUSED, State.WAITING, Event.BACKGROUND, State.IDLE, Event.UNPAIRED, State.UNPAIRED);
        row(State.RECONNECTING, Event.READY, State.CONNECTED, Event.FAILED, State.WAITING, Event.REFUSED, State.WAITING,
            Event.BACKGROUND, State.IDLE, Event.UNPAIRED, State.UNPAIRED);
        row(State.WAITING, Event.READY, State.CONNECTED, Event.FOREGROUND, State.CONNECTING,
            Event.RETRY, State.CONNECTING, Event.FAILED, State.WAITING, Event.REFUSED, State.WAITING,
            Event.BACKGROUND, State.IDLE, Event.UNPAIRED, State.UNPAIRED);
    }

    @Test
    public void everyEventInEveryState() {
        for (State from : State.values()) {
            for (Event event : Event.values()) {
                machine = in(from);
                String reason = machine.reason();
                Set<Effect> effects = machine.on(event, event == Event.BYE ? "sleep" : "no_answer");
                State expected = TABLE.get(from).get(event);
                String row = event + " in " + from;
                assertEquals(row, expected == null ? from : expected, machine.state());
                if (expected == null) {
                    assertTrue(row, effects.isEmpty());
                    assertEquals(row, reason, machine.reason());
                }
                assertEquals("only waiting has a reason", machine.state() == State.WAITING, machine.reason() != null);
            }
        }
    }

    @Test
    public void whatFollows() {
        assertEquals(EnumSet.of(Effect.TRY_LINES), machine.on(Event.FOREGROUND, null));
        assertEquals(EnumSet.of(Effect.SCHEDULE_RETRY), machine.on(Event.FAILED, "no_answer"));
        assertEquals(EnumSet.of(Effect.TRY_LINES), machine.on(Event.RETRY, null));
        assertEquals(EnumSet.noneOf(Effect.class), machine.on(Event.READY, null));
        assertEquals(EnumSet.of(Effect.CLOSE_ALL, Effect.START_GRACE, Effect.TRY_LINES), machine.on(Event.LOST, null));
        assertEquals(EnumSet.of(Effect.TRY_LINES), machine.on(Event.GRACE_OVER, null));
        assertEquals(EnumSet.of(Effect.CLOSE_ALL), machine.on(Event.BACKGROUND, null));
        assertTrue("the old line closes before a new one is tried",
            Effect.CLOSE_ALL.ordinal() < Effect.TRY_LINES.ordinal());
    }

    @Test
    public void aPairingWhileTheAppIsAwayWaitsForIt() {
        machine = new LinkMachine(false);
        machine.on(Event.PAIRED, null);
        assertEquals(State.IDLE, machine.state());
        machine = new LinkMachine(false);
        machine.on(Event.FOREGROUND, null);
        machine.on(Event.PAIRED, null);
        assertEquals(State.CONNECTING, machine.state());
    }

    @Test
    public void theLinesAreTriedEverMoreRarelyUntilOneAnswers() {
        machine.on(Event.FOREGROUND, null);
        for (long expected : new long[] {5_000, 10_000, 20_000, 30_000, 30_000}) {
            machine.on(Event.FAILED, "no_answer");
            assertEquals(expected, machine.retryIn());
        }
        machine.on(Event.RETRY, null);
        machine.on(Event.FAILED, "no_answer");
        assertEquals("the user asked, so it starts over", 5_000, machine.retryIn());
        machine.on(Event.FAILED, "no_answer");
        machine.on(Event.READY, null);
        machine.on(Event.LOST, null);
        machine.on(Event.GRACE_OVER, null);
        machine.on(Event.FAILED, "no_answer");
        assertEquals(5_000, machine.retryIn());
    }

    @Test
    public void whatThePcSaysWhenItLeaves() {
        assertEquals("pc_asleep", afterBye("sleep"));
        assertEquals("pc_off", afterBye("shutdown"));
        assertEquals("updating", afterBye("replaced"));
        assertEquals(20_000, machine.retryIn());
        assertEquals("cut", afterBye("cut"));
        assertEquals(600_000, machine.retryIn());
        assertNull("a word of a newer PC is a lost line", afterBye("something new"));
        assertEquals(State.GRACE, machine.state());
    }

    private String afterBye(String said) {
        machine = in(State.CONNECTED);
        assertTrue(machine.on(Event.BYE, said).contains(Effect.CLOSE_ALL));
        return machine.reason();
    }

    @Test
    public void onlyASearchWelcomesAnAnswer() {
        for (State state : State.values()) {
            boolean expected = TABLE.get(state).containsKey(Event.READY);
            assertEquals(state.name(), expected, in(state).searching());
        }
    }

    private static LinkMachine in(State state) {
        LinkMachine machine = new LinkMachine(state != State.UNPAIRED);
        if (state == State.IDLE) return machine;
        machine.on(Event.FOREGROUND, null);
        switch (state) {
            case CONNECTED -> machine.on(Event.READY, null);
            case GRACE -> {
                machine.on(Event.READY, null);
                machine.on(Event.LOST, null);
            }
            case RECONNECTING -> {
                machine.on(Event.READY, null);
                machine.on(Event.LOST, null);
                machine.on(Event.GRACE_OVER, null);
            }
            case WAITING -> machine.on(Event.FAILED, "other_network");
            default -> { }
        }
        assertEquals(state, machine.state());
        return machine;
    }

    // --- the queue between the finger and the line ---

    private final MotionQueue queue = new MotionQueue();
    private final byte[] packet = new byte[Wire.PACKET];

    @Test
    public void aNewerPacketTakesThePlaceOfAWaitingOne() {
        assertTrue(queue.put(0, 7, 0, 1_000, 10, 0));
        assertFalse(queue.put(0, 7, 1, 1_008, 20, 0));
        assertFalse(queue.put(0, 7, 2, 1_016, 30, 0));
        assertTrue(queue.take());
        assertArrives(0, 7, 2, 1_016, 30);
        assertFalse(queue.take());
    }

    @Test
    public void anotherGestureOrAMessageBetweenThemKeepsTheOrder() {
        assertTrue(queue.put(0, 7, 0, 1_000, 10, 0));
        assertTrue(queue.put(1, 8, 0, 1_008, 20, 0));
        queue.seal();
        assertTrue(queue.put(1, 8, 1, 1_016, 30, 0));
        assertTrue(queue.take());
        assertArrives(0, 7, 0, 1_000, 10);
        assertTrue(queue.take());
        assertArrives(1, 8, 0, 1_008, 20);
        assertTrue(queue.take());
        assertArrives(1, 8, 1, 1_016, 30);
    }

    @Test
    public void aLineThatHangsDoesNotFillTheMemory() throws Exception {
        for (int i = 0; i < 16; i++) assertTrue(queue.put(0, i, 0, i, i, 0));
        assertFalse(queue.put(0, 16, 0, 16, 16, 0));
        for (int i = 0; i < 16; i++) {
            assertTrue(queue.take());
            assertArrives(0, i, 0, i, i);
        }
        assertFalse(queue.take());
        assertTrue(queue.put(0, 17, 0, 17, 17, 0));
        queue.clear();
        assertFalse(queue.take());
        assertEquals(16, queue.times().getLong("count"));
        assertTrue(queue.times().getInt("p50") <= queue.times().getInt("p95"));
    }

    private void assertArrives(int mode, int gesture, long seq, long time, int x) {
        byte[] expected = new byte[Wire.PACKET];
        int length = Wire.motion(expected, false, mode, false, gesture, seq, time, x, 0);
        assertEquals(length, queue.packet(packet, false));
        assertArrayEquals(expected, packet);
    }
}
