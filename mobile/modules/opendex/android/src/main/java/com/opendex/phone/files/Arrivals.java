package com.opendex.phone.files;

import android.content.Context;
import android.net.Uri;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.link.Wire;
import com.opendex.phone.link.Wire.Problem;

/** A file that OpenDeX has put on this phone. The app hears of it through the door and tells the user. */
public final class Arrivals {
    private static final int LONGEST = 200;

    private Arrivals() {}

    /** Any thread. Only an address of Android's own media collection counts: the notice opens it. */
    public static void show(Context context, String name, String uri, String mime) throws Problem {
        Uri place = Uri.parse(uri);
        boolean isMedia = "content".equals(place.getScheme()) && "media".equals(place.getAuthority());
        if (!isMedia || name.isBlank() || name.length() > LONGEST) throw new Problem("bad_message");
        // The file lies where it belongs in any case. The screens ask for the permission while they are in front.
        LinkCore link = LinkCore.get(context);
        if (!Notices.arrived(context, name, place, mime) && link.isInFront()) link.announce(Wire.message("arrived"));
    }
}
