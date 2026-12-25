package com.opendex.phone.keys;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import com.opendex.phone.keys.TypingDiff.Diff;
import java.util.List;
import java.util.Random;
import org.junit.Test;

public class TypingDiffTest {
    private static final String FAMILY = "👨‍👩‍👧";
    private static final String WAVE = "👋🏽";
    private static final String TURKEY = "🇹🇷";

    private static void turns(String old, String now, int deleted, String inserted) {
        assertEquals(new Diff(deleted, inserted), TypingDiff.diff(old, now));
    }

    @Test
    public void lettersAreAddedAndTakenAtTheEnd() {
        turns("", "a", 0, "a");
        turns("ab", "abc", 0, "c");
        turns("abc", "ab", 1, "");
        turns("abc", "", 3, "");
        turns("abc", "abc", 0, "");
    }

    @Test
    public void aCorrectionIsWrittenAnewFromWhereItBegins() {
        turns("tesekkür", "teşekkür", 6, "şekkür");
        turns("tesekkür", "teşekkür ", 6, "şekkür ");
        turns("bir iki uc", "bir üç uc", 6, "üç uc");
    }

    @Test
    public void theFourTurkishIsAreFourLetters() {
        turns("i", "ı", 1, "ı");
        turns("I", "İ", 1, "İ");
        turns("ışık", "Işık", 4, "Işık");
    }

    @Test
    public void anEmojiIsOneCharacterHoweverItIsMade() {
        turns("a😀", "a", 1, "");
        turns("😀", "😁", 1, "😁");   // the first half of both is the same
        turns(FAMILY + WAVE + TURKEY + "1️⃣", "", 4, "");
        turns("👋", WAVE, 1, WAVE);
        turns(TURKEY, "🇹", 1, "🇹");
        turns(FAMILY + "a", FAMILY + "b", 1, "b");
    }

    @Test
    public void anAccentGoesAlone() {
        turns("e\u0301", "e", 1, "");
        turns("e", "e\u0301", 0, "\u0301");
        turns("क्\u200Dष", "क्", 2, "");   // a joiner between letters is a character of its own
    }

    @Test
    public void aBrokenHalfIsNoReasonToStop() {
        turns("\uD83D", "\uD83D\uDE00", 1, "\uD83D\uDE00");
        turns("👨\u200D", "👨", 1, "");
    }

    @Test
    public void aLongTextIsCutBetweenCharacters() {
        assertEquals(List.of(), TypingDiff.chunk("", 1_000));
        assertEquals(List.of("ab", "c"), TypingDiff.chunk("abc", 2));
        assertEquals(List.of("a", "😀", "b"), TypingDiff.chunk("a😀b", 2));
        String text = "😀ç".repeat(1_000);
        List<String> pieces = TypingDiff.chunk(text, 1_000);
        assertEquals(text, String.join("", pieces));
        for (String piece : pieces) assertTrue(piece.length() <= 1_000);
    }

    /** What a program does with it: Backspace, then the rest. */
    @Test
    public void whateverHappensOnThePhoneHappensOnThePc() {
        String[] parts = {"a", "ı", "İ", "ş", " ", "😀", FAMILY, WAVE, TURKEY, "e\u0301", "\n"};
        Random random = new Random(7);
        StringBuilder pc = new StringBuilder();
        String phone = "";
        for (int i = 0; i < 5_000; i++) {
            String now = phone;
            if (random.nextInt(4) == 0 && !now.isEmpty()) {
                int cut = 0;
                for (int skip = random.nextInt(6); skip > 0; skip--) cut = TypingDiff.next(now, cut);
                now = now.substring(0, cut);
            }
            if (random.nextInt(3) > 0) now += parts[random.nextInt(parts.length)];
            Diff diff = TypingDiff.diff(phone, now);
            for (int n = 0; n < diff.deleted(); n++) backspace(pc);
            pc.append(diff.inserted());
            phone = now;
            assertEquals(phone, pc.toString());
        }
    }

    private static void backspace(StringBuilder text) {
        int start = 0;
        for (int at = 0; at < text.length(); at = TypingDiff.next(text.toString(), at)) start = at;
        text.setLength(start);
    }
}
