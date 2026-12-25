package com.opendex.phone.link;

import androidx.annotation.Nullable;
import java.util.EnumSet;
import java.util.Set;

/**
 * Where the connection stands and what follows from an event. No socket, no thread and no clock: {@link LinkCore}
 * brings the events and carries out the effects. An event that the state does not expect changes nothing.
 */
final class LinkMachine {
    enum State { UNPAIRED, IDLE, CONNECTING, CONNECTED, GRACE, RECONNECTING, WAITING }

    enum Event { PAIRED, UNPAIRED, FOREGROUND, BACKGROUND, READY, LOST, GRACE_OVER, FAILED, REFUSED, BYE, RETRY }

    /** In the order in which they are carried out. */
    enum Effect { CLOSE_ALL, START_GRACE, TRY_LINES, SCHEDULE_RETRY }

    private static final long[] RETRY_MS = {5_000, 10_000, 20_000, 30_000};
    private static final long CUT_MS = 600_000;       // the person at the PC cut the line: do not come back by itself
    private static final long UPDATING_MS = 20_000;

    private State state;
    @Nullable private String reason;
    private boolean front;
    private int failures;

    LinkMachine(boolean paired) {
        state = paired ? State.IDLE : State.UNPAIRED;
    }

    State state() {
        return state;
    }

    /** Why the state is WAITING, one of the shared names, otherwise null. */
    @Nullable
    String reason() {
        return reason;
    }

    /** With {@link Effect#SCHEDULE_RETRY}: after how many milliseconds the lines are tried again. */
    long retryIn() {
        if ("cut".equals(reason)) return CUT_MS;
        if ("updating".equals(reason)) return UPDATING_MS;
        return RETRY_MS[Math.min(Math.max(failures, 1), RETRY_MS.length) - 1];
    }

    /** {@code detail} is the reason of FAILED, the code of REFUSED and the PC's reason of BYE. */
    Set<Effect> on(Event event, @Nullable String detail) {
        if (event == Event.FOREGROUND) front = true;
        if (event == Event.BACKGROUND) front = false;
        return switch (event) {
            case PAIRED -> {
                if (state != State.UNPAIRED) yield none();
                yield front ? connect() : go(State.IDLE);
            }
            case UNPAIRED -> state == State.UNPAIRED ? none() : go(State.UNPAIRED, Effect.CLOSE_ALL);
            case FOREGROUND, RETRY -> {
                boolean expected = state == State.WAITING || event == Event.FOREGROUND && state == State.IDLE;
                yield expected ? connect() : none();
            }
            case BACKGROUND ->
                state == State.UNPAIRED || state == State.IDLE ? none() : go(State.IDLE, Effect.CLOSE_ALL);
            case READY -> {
                if (!searching()) yield none();
                failures = 0;
                yield go(State.CONNECTED);
            }
            case LOST -> state == State.CONNECTED
                ? go(State.GRACE, Effect.CLOSE_ALL, Effect.START_GRACE, Effect.TRY_LINES)
                : none();
            case GRACE_OVER -> state == State.GRACE ? go(State.RECONNECTING, Effect.TRY_LINES) : none();
            // While waiting, the lines are tried without a word; only the reason may have become another one.
            case FAILED -> searching() && state != State.GRACE ? waitFor(detail) : none();
            case REFUSED -> searching() ? waitFor(detail) : none();
            case BYE -> state == State.CONNECTED ? bye(detail) : none();
        };
    }

    private Set<Effect> bye(@Nullable String said) {
        String why = switch (said == null ? "" : said) {
            case "sleep" -> "pc_asleep";
            case "shutdown" -> "pc_off";
            case "cut" -> "cut";
            case "replaced" -> "updating";
            default -> null;
        };
        if (why == null) return on(Event.LOST, null);
        Set<Effect> effects = waitFor(why);
        effects.add(Effect.CLOSE_ALL);
        return effects;
    }

    /** Whether an answer from the PC would be welcome now. */
    boolean searching() {
        return switch (state) {
            case CONNECTING, GRACE, RECONNECTING, WAITING -> true;
            case UNPAIRED, IDLE, CONNECTED -> false;
        };
    }

    private Set<Effect> connect() {
        failures = 0;
        return go(State.CONNECTING, Effect.TRY_LINES);
    }

    private Set<Effect> waitFor(@Nullable String why) {
        failures++;
        Set<Effect> effects = go(State.WAITING, Effect.SCHEDULE_RETRY);
        reason = why;
        return effects;
    }

    private Set<Effect> go(State next, Effect... effects) {
        state = next;
        reason = null;
        Set<Effect> set = none();
        for (Effect effect : effects) set.add(effect);
        return set;
    }

    private static Set<Effect> none() {
        return EnumSet.noneOf(Effect.class);
    }
}
