package com.opendex.phone.reply;

import androidx.annotation.Nullable;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Which button is answered, whether it is still the same chat, and what has been sent already. No Android types. */
final class ReplyRules {
    /** What the result of a number is while nobody knows it. */
    static final String UNKNOWN = "unknown";
    static final String SENT = "";

    private static final int REPLY = 1;                // Notification.Action.SEMANTIC_ACTION_REPLY
    private static final int MOST_NUMBERS = 64;
    private static final int LONGEST_NAME = 120;

    record Button(boolean takesText, boolean sends, int meaning) {}

    private final Map<String, String> results = new LinkedHashMap<>() {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, String> eldest) {
            return size() > MOST_NUMBERS;
        }
    };

    /**
     * The button that takes a written answer, or -1. The helper that offers the answer on the PC has the same rule
     * (ReplyFacts.java in backend/java), and its test the same cases.
     */
    static int pick(List<Button> buttons) {
        int first = -1;
        for (int i = 0; i < buttons.size(); i++) {
            Button button = buttons.get(i);
            if (!button.takesText() || !button.sends()) continue;
            if (button.meaning() == REPLY) return i;
            if (first < 0) first = i;
        }
        return first;
    }

    /** As ReplyFacts names a chat: the group's name, else the title. */
    static String chat(@Nullable CharSequence conversation, @Nullable CharSequence title) {
        CharSequence name = conversation != null && conversation.length() > 0 ? conversation : title;
        if (name == null) return "";
        return name.length() > LONGEST_NAME ? name.subSequence(0, LONGEST_NAME).toString() : name.toString();
    }

    /**
     * An app may use one notification for the next chat. Its number for the chat decides where there is one, because the
     * name may say "Ali (3 messages)" by now.
     */
    static boolean sameChat(String wantedId, String wantedName, @Nullable String id, String name) {
        return wantedId.isEmpty() ? wantedName.equals(name) : wantedId.equals(id);
    }

    /** What came of this number, or null when it is new. One that never got a result is {@link #UNKNOWN} for ever. */
    @Nullable
    String seen(String number) {
        return results.get(number);
    }

    void record(String number, String result) {
        results.put(number, result);
    }
}
