package com.opendex.tools.daemon;


import java.lang.reflect.Method;
import java.util.*;
import java.util.concurrent.*;

import static com.opendex.tools.daemon.DaemonState.*;
import static com.opendex.tools.daemon.Reflect.*;
import static com.opendex.tools.daemon.Exec.*;
import static com.opendex.tools.daemon.MediaArtwork.*;
import static com.opendex.tools.daemon.MediaSessions.*;
import static com.opendex.tools.daemon.TaskLookup.*;
import static com.opendex.tools.daemon.TaskWindowing.*;
import static com.opendex.tools.daemon.DisplayControl.*;
import static com.opendex.tools.daemon.HardwareControl.*;

/** Type-safe reflection over hidden framework classes, tolerant of OEM signature drift. */
public final class Reflect {

    private Reflect() {}

    /** Marks "the reflective call itself failed" — distinct from a successful call that returned null (void). */
    public static final Object INVOKE_FAILED = new Object();

    /** Exact signature first; if it doesn't exist (OEM/version drift), any public overload with the same name and
     * arity. Returns the call's result (null for a void method) or {@link #INVOKE_FAILED}. */
    public static Object invoke(Object target, String method, Class<?>[] paramTypes, Object... args) {
        if (target == null) return INVOKE_FAILED;
        try {
            Method m = target.getClass().getMethod(method, paramTypes);
            m.setAccessible(true);
            return m.invoke(target, args);
        } catch (NoSuchMethodException e) {
            for (Method m2 : target.getClass().getMethods()) {
                if (m2.getName().equals(method) && m2.getParameterTypes().length == args.length) {
                    try { return m2.invoke(target, args); } catch (Throwable ignored) {}
                }
            }
        } catch (Throwable ignored) {}
        return INVOKE_FAILED;
    }

    /** For VOID AIDL/Binder methods. Method.invoke() returns null on success for a
     * void method — treating that as "failure" caused double-invocation bugs
     * (media play/pause fired twice, display power toggled twice). */
    public static boolean invokeVoid(Object target, String method, Class<?>[] paramTypes, Object... args) {
        return invoke(target, method, paramTypes, args) != INVOKE_FAILED;
    }

    /** For methods that actually return a value (null on failure). */
    public static Object invokeReturn(Object target, String method, Class<?>[] paramTypes, Object... args) {
        Object result = invoke(target, method, paramTypes, args);
        return result == INVOKE_FAILED ? null : result;
    }

    public static List<?> listOf(Object raw) {
        if (raw instanceof List) return (List<?>) raw;
        if (raw instanceof Object[]) return Arrays.asList((Object[]) raw);
        if (raw instanceof Iterable) {
            List<Object> out = new ArrayList<>();
            for (Object o : (Iterable<?>) raw) out.add(o);
            return out;
        }
        return Collections.emptyList();
    }

    public static Object firstField(Object o, String... names) {
        for (String n : names) {
            try {
                return o.getClass().getField(n).get(o);
            } catch (Throwable ignored) {}
        }
        return null;
    }

    public static int intField(Object o, String name, int fallback) {
        try {
            return o.getClass().getField(name).getInt(o);
        } catch (Throwable t) {
            return fallback;
        }
    }

    public static boolean boolField(Object o, String name) {
        try {
            return o.getClass().getField(name).getBoolean(o);
        } catch (Throwable t) {
            return false;
        }
    }
}
