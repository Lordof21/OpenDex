package com.opendex.phone.system;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.app.StatusBarManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;
import com.opendex.phone.lib.R;
import com.opendex.phone.link.LinkCore;

/** The tile in Android's quick settings: from anywhere to the touchpad. It only shows the connection and makes none. */
public final class PadTileService extends TileService {
    /** App.tsx brings the pad to the front for it, whichever tab was there last. */
    private static final Uri PAD = Uri.parse("opendex://pad");

    /** Android asks the user whether the tile may be added; one that is there already is not asked about. */
    public static void offer(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        context.getSystemService(StatusBarManager.class).requestAddTileService(
            new ComponentName(context, PadTileService.class), context.getString(R.string.opendex_tile),
            Icon.createWithResource(context, R.drawable.opendex_tile), context.getMainExecutor(), result -> {});
    }

    @Override
    public void onStartListening() {
        Tile tile = getQsTile();
        if (tile == null) return;
        String pc = LinkCore.get(this).connectedPc();
        tile.setState(pc == null ? Tile.STATE_INACTIVE : Tile.STATE_ACTIVE);
        tile.setSubtitle(pc == null ? getString(R.string.opendex_tile_nobody) : pc);
        tile.updateTile();
    }

    @Override
    public void onClick() {
        if (isLocked()) unlockAndRun(this::open);
        else open();
    }

    @SuppressWarnings("deprecation")
    @SuppressLint("StartActivityAndCollapseDeprecated")   // the new call begins with Android 14, the old one ends there
    private void open() {
        Intent app = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (app == null) return;
        app.setAction(Intent.ACTION_VIEW).setData(PAD);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startActivityAndCollapse(PendingIntent.getActivity(this, 0, app, PendingIntent.FLAG_IMMUTABLE));
        } else {
            startActivityAndCollapse(app);
        }
    }
}
