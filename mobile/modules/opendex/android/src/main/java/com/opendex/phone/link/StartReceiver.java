package com.opendex.phone.link;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The phone has started, or this app was updated: from now on the PC can call it again. */
public final class StartReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            LinkCore.get(context).keepWaiting();
        }
    }
}
