package com.opendex.phone.reply;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.opendex.phone.reply.ReplyRules.Button;
import java.util.List;
import org.junit.Test;

/** The cases of {@code pick} are those of replyFacts() in backend/java/test/…/PureClassesSelfTest.java. */
public class ReplyRulesTest {
    private static final int NONE = 0;
    private static final int REPLY = 1;
    private static final int DELETE = 4;

    @Test
    public void theButtonThatTakesTheText() {
        assertEquals(0, ReplyRules.pick(List.of(new Button(true, true, REPLY))));
        assertEquals(1, ReplyRules.pick(List.of(new Button(false, true, DELETE), new Button(true, true, REPLY))));
        assertEquals(1, ReplyRules.pick(List.of(new Button(true, true, NONE), new Button(true, true, REPLY))));
        assertEquals(1, ReplyRules.pick(List.of(new Button(false, true, NONE), new Button(true, true, NONE))));
        assertEquals("ready choices only", -1, ReplyRules.pick(List.of(new Button(false, true, REPLY))));
        assertEquals("nothing to send it with", -1, ReplyRules.pick(List.of(new Button(true, false, REPLY))));
        assertEquals(-1, ReplyRules.pick(List.of()));
    }

    @Test
    public void theSameChat() {
        assertTrue(ReplyRules.sameChat("c1", "Ali", "c1", "Ali"));
        assertTrue("the name counts the messages", ReplyRules.sameChat("c1", "Ali", "c1", "Ali (3)"));
        assertFalse("another chat of the same name", ReplyRules.sameChat("c1", "Ali", "c2", "Ali"));
        assertFalse("the number is gone", ReplyRules.sameChat("c1", "Ali", null, "Ali"));
        assertTrue(ReplyRules.sameChat("", "Ali", null, "Ali"));
        assertFalse(ReplyRules.sameChat("", "Ali", "c1", "Veli"));
    }

    @Test
    public void aLongNameIsCutAsOnThePc() {
        assertEquals("Aile", ReplyRules.chat("Aile", "Ali"));
        assertEquals("Ali", ReplyRules.chat("", "Ali"));
        assertEquals("", ReplyRules.chat(null, null));
        assertEquals(120, ReplyRules.chat("x".repeat(200), null).length());
    }

    @Test
    public void aNumberIsAnsweredOnceAndTheOldestIsForgotten() {
        ReplyRules rules = new ReplyRules();
        assertNull(rules.seen("0"));
        rules.record("0", ReplyRules.UNKNOWN);
        assertEquals("a send that never ended", ReplyRules.UNKNOWN, rules.seen("0"));
        rules.record("0", ReplyRules.SENT);
        assertEquals(ReplyRules.SENT, rules.seen("0"));
        for (int i = 1; i < 64; i++) rules.record("" + i, ReplyRules.SENT);
        assertEquals(ReplyRules.SENT, rules.seen("0"));
        rules.record("64", "cancelled");
        assertNull(rules.seen("0"));
        assertEquals("cancelled", rules.seen("64"));
    }
}
