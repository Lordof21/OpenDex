package com.opendex.tools;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** The pure readers behind {@link Companion} — no Android types, so they run (and are tested) on a plain JVM. */
final class CompanionFacts {

    private CompanionFacts() {}

    /**
     * Does one of Android's component lists name a component of {@code pkg}? They look like {@code pkg/.Class:other/.Class};
     * the list of keyboards has a {@code ;subtype} behind each name, too.
     */
    static boolean names(String list, String pkg) {
        return !componentsOf(list, pkg, true).isEmpty();
    }

    /** The first component in the list that is not from {@code pkg}; null when there is none. */
    static String another(String list, String pkg) {
        List<String> others = componentsOf(list, pkg, false);
        return others.isEmpty() ? null : others.get(0);
    }

    private static List<String> componentsOf(String list, String pkg, boolean ours) {
        List<String> found = new ArrayList<>();
        if (list == null) return found;
        for (String entry : list.split(":")) {
            String component = entry.split(";", 2)[0].trim();
            if (component.contains("/") && component.startsWith(pkg + "/") == ours) found.add(component);
        }
        return found;
    }

    /** SHA-256 of the signing certificate in lower-case hex; several signers are hashed together, in a fixed order. */
    static String fingerprint(List<byte[]> certificates) throws NoSuchAlgorithmException {
        List<String> each = new ArrayList<>();
        for (byte[] certificate : certificates) each.add(sha256(certificate));
        if (each.size() < 2) return each.isEmpty() ? "" : each.get(0);
        Collections.sort(each);
        return sha256(String.join("", each).getBytes(StandardCharsets.US_ASCII));
    }

    private static String sha256(byte[] data) throws NoSuchAlgorithmException {
        StringBuilder hex = new StringBuilder(64);
        for (byte b : MessageDigest.getInstance("SHA-256").digest(data)) {
            hex.append(Character.forDigit(b >> 4 & 15, 16)).append(Character.forDigit(b & 15, 16));
        }
        return hex.toString();
    }
}
