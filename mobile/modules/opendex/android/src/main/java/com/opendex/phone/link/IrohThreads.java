package com.opendex.phone.link;

import android.util.Log;
import com.sun.jna.Callback;
import com.sun.jna.CallbackThreadInitializer;
import com.sun.jna.Native;

/** One switch of JNA's, through which iroh is called. */
final class IrohThreads {
    /** Internal to iroh's Kotlin, so it is found by its name; proguard-rules.pro keeps that. */
    private static final String REPORTS = "computer.iroh.uniffiRustFutureContinuationCallbackImpl";

    private IrohThreads() {}

    /**
     * iroh's own threads report every finished call to Java. By default JNA makes such a thread a new Java thread each time
     * and takes that away again, three or four times per packet. Now it stays one until it ends. Without this everything
     * works, only slower.
     */
    static void stayAttached() {
        try {
            Callback reports = (Callback) Class.forName(REPORTS).getField("INSTANCE").get(null);
            Native.setCallbackThreadInitializer(reports, new CallbackThreadInitializer(true, false, "opendex-iroh"));
        } catch (ReflectiveOperationException another) {
            Log.w("OpenDeXIroh", "another iroh: its threads come and go");
        }
    }
}
