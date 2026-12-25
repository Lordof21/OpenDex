package com.opendex.phone.system;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import java.util.List;

/** OpenDeX on the phone's home screen. Android, or the launcher, asks the user before anything is put there. */
public final class HomeShortcut {
    private static final String ID = "opendex";

    private HomeShortcut() {}

    /** Whether it may still be offered: this launcher takes shortcuts, and ours is not there yet. */
    public static boolean isMissing(Context context) {
        ShortcutManager shortcuts = context.getSystemService(ShortcutManager.class);
        return shortcuts.isRequestPinShortcutSupported()
            && shortcuts.getPinnedShortcuts().stream().noneMatch(there -> there.getId().equals(ID));
    }

    public static void offer(Context context) {
        Intent open = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (open == null) return;
        CharSequence name = context.getApplicationInfo().loadLabel(context.getPackageManager());
        ShortcutInfo shortcut = new ShortcutInfo.Builder(context, ID)
            .setShortLabel(name)
            .setIcon(Icon.createWithResource(context, context.getApplicationInfo().icon))
            .setIntent(open.setAction(Intent.ACTION_MAIN))
            .build();
        ShortcutManager shortcuts = context.getSystemService(ShortcutManager.class);
        shortcuts.enableShortcuts(List.of(ID));   // one that the user took away may come back
        shortcuts.requestPinShortcut(shortcut, null);
    }
}
