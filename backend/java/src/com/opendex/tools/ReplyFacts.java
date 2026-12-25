package com.opendex.tools;

/** What of a notification can be answered in writing. No Android types: the JVM self-test runs it. */
final class ReplyFacts {
    /** Notification.Action.SEMANTIC_ACTION_REPLY */
    static final int REPLY = 1;
    private static final int LONGEST_NAME = 120;

    private ReplyFacts() {}

    /**
     * The button that takes a written answer, or -1. A button counts when it has a field for free text and something to send
     * it with. Of several, the one the app itself calls a reply; the title says nothing, because it is in every language. The
     * phone app has the same rule (ReplyRules.java), and its test the same cases.
     */
    static int pick(boolean[] takesText, boolean[] sends, int[] meaning) {
        int first = -1;
        for (int i = 0; i < takesText.length; i++) {
            if (!takesText[i] || !sends[i]) continue;
            if (meaning[i] == REPLY) return i;
            if (first < 0) first = i;
        }
        return first;
    }

    /** Who one answers: the group's name, else the title. */
    static String chat(CharSequence conversation, CharSequence title) {
        CharSequence name = conversation != null && conversation.length() > 0 ? conversation : title;
        return name == null ? "" : clip(name, LONGEST_NAME);
    }

    static String clip(CharSequence text, int longest) {
        return text.length() > longest ? text.subSequence(0, longest).toString() : text.toString();
    }
}
