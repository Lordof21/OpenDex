package com.opendex.phone.files;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import androidx.annotation.Nullable;
import androidx.core.content.IntentCompat;
import com.opendex.phone.files.FileSender.Draft;
import com.opendex.phone.lib.R;
import java.util.ArrayList;
import java.util.List;

/** "Send to PC" in Android's share sheet. */
public final class ShareActivity extends SendCard {
    private static final int LONGEST_LINK = 4_000;
    private static final int LONGEST_TITLE = 80;

    @Override
    protected void onCreate(@Nullable Bundle state) {
        super.onCreate(state);
        List<Draft> drafts = read(getIntent());
        if (drafts.isEmpty()) say(getString(R.string.opendex_nothing), true);
        else send(drafts, null);
    }

    /** Another app wrote this, so nothing in it is taken for granted. */
    private List<Draft> read(Intent intent) {
        List<Draft> drafts = new ArrayList<>();
        String mime = intent.getType() == null ? "" : intent.getType();
        try {
            String unnamed = unnamed();
            for (Uri uri : sources(intent)) {
                if (drafts.size() == MOST) break;
                if (isForeign(uri)) drafts.add(new Draft("file", uri, unnamed, mime, ""));
            }
            CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (drafts.isEmpty() && text != null && !text.toString().isBlank()) {
                String whole = text.toString();
                String trimmed = whole.trim();
                boolean isLink = trimmed.matches("(?i)https?://\\S+") && trimmed.length() <= LONGEST_LINK;
                String first = trimmed.substring(0, Math.min(trimmed.length(), LONGEST_TITLE)).lines()
                    .findFirst().orElse("");
                drafts.add(new Draft(isLink ? "link" : "text", null, first, "text/plain", isLink ? trimmed : whole));
            }
        } catch (RuntimeException broken) {      // extras of a class that is not here, or not what they should be
            drafts.clear();
        }
        return drafts;
    }

    private static List<Uri> sources(Intent intent) {
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            List<Uri> several = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            return several == null ? List.of() : several;
        }
        Uri one = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
        return one == null ? List.of() : List.of(one);
    }

    /** Nobody may have this app read its own files for them. */
    private boolean isForeign(@Nullable Uri uri) {
        return uri != null && "content".equals(uri.getScheme()) && uri.getAuthority() != null
            && !uri.getAuthority().contains(getPackageName());
    }
}
