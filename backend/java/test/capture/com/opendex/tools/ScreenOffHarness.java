package com.opendex.tools;

import android.os.ServiceManager;
import android.view.SurfaceControl;

import com.opendex.tools.daemon.DisplayControl;

/** The daemon's own "phone screen off" and "on" again: which way was taken, and does the display behind the panel keep running? */
public final class ScreenOffHarness {
    public static void main(String[] args) {
        String off = DisplayControl.applyDisplayPower(0, false);
        String dark = "off=" + off + " display=" + ServiceManager.displayOn + " panels=" + SurfaceControl.MODES;
        DisplayControl.applyDisplayPower(0, true);
        System.out.println("RESULT " + dark + " | on: display=" + ServiceManager.displayOn + " panels=" + SurfaceControl.MODES);
        System.exit(0);
    }
}
