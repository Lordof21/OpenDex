package com.opendex.tools;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Where a HyperOS mini window stands, read from SystemUI's WMShell dump. No Android types: tested on a plain JVM. */
public final class MiniWindowFacts {

    private MiniWindowFacts() {}

    /** {x, y} of the middle of this task's mini window, or null when the dump does not say. */
    public static int[] centre(String dump, int taskId) {
        String block = block(dump, taskId);
        if (block == null) return null;
        int x = 0, y = 0;
        Float cx = number(block, "folmeCenterX"), top = number(block, "destinationActualTopY"), height = number(block, "folmeHeight");
        if (cx != null && top != null) {
            x = Math.round(cx);
            y = Math.round(top + (height == null ? 200f : height) / 2f);
        } else {
            Matcher box = Pattern.compile("smallWindowBounds=\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]").matcher(block);
            if (box.find()) {
                x = (Integer.parseInt(box.group(1)) + Integer.parseInt(box.group(3))) / 2;
                y = (Integer.parseInt(box.group(2)) + Integer.parseInt(box.group(4))) / 2;
            }
        }
        return x > 0 && y > 0 ? new int[] {x, y} : null;
    }

    /** What the dump says about this task: up to the next one. Task 12 is not task 123. */
    private static String block(String dump, int taskId) {
        if (dump == null) return null;
        Matcher at = Pattern.compile("mTaskId=" + taskId + "(?!\\d)").matcher(dump);
        if (!at.find()) return null;
        int next = dump.indexOf("MiuiFreeformModeTaskInfo", at.end());
        return next < 0 ? dump.substring(at.start()) : dump.substring(at.start(), next);
    }

    private static Float number(String block, String name) {
        Matcher m = Pattern.compile(name + "=(\\d+(?:\\.\\d+)?)").matcher(block);
        return m.find() ? Float.valueOf(m.group(1)) : null;
    }
}
