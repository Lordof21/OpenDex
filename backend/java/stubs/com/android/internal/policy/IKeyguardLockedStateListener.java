package com.android.internal.policy;

import android.os.Binder;
import android.os.IBinder;
import android.os.IInterface;

/** Compile-only stand-in for the hidden framework interface (never dexed: see build.py STUBS_DIR). */
public interface IKeyguardLockedStateListener extends IInterface {
    void onKeyguardLockedStateChanged(boolean isKeyguardLocked);

    abstract class Stub extends Binder implements IKeyguardLockedStateListener {
        @Override
        public IBinder asBinder() {
            throw new RuntimeException("stub");
        }
    }
}
