package com.opendex.phone.files;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.format.DateFormat;
import android.view.View;
import android.widget.Button;
import android.widget.TextView;
import androidx.annotation.Nullable;
import androidx.core.content.IntentCompat;
import com.opendex.phone.files.FileSender.Draft;
import com.opendex.phone.files.Item.State;
import com.opendex.phone.lib.R;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.link.PairStore.Pair;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Set;

/**
 * "Send to PC" in Android's share sheet: a small card that says what becomes of it and goes away. The app itself does
 * not open, and whoever shares stays where they are.
 */
public final class ShareActivity extends Activity implements FileSender.Watcher {
    private static final int MOST = 50;
    private static final int LONGEST_LINK = 4_000;
    private static final int LONGEST_TITLE = 80;
    private static final long CLOSE_MS = 1_500;
    /** To change the PC; and a little longer than the sender looks for one. */
    private static final long CHOOSE_MS = 3_500;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable close = this::finish;
    private FileSender sender;
    private TextView title;
    private Button button;
    @Nullable private Pair pc;
    private List<Pair> pcs = List.of();
    private Set<String> ids = Set.of();
    private boolean isClosing;

    @Override
    protected void onCreate(@Nullable Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.opendex_share);
        title = findViewById(R.id.opendex_title);
        button = findViewById(R.id.opendex_button);
        findViewById(R.id.opendex_outside).setOnClickListener(view -> finish());
        List<Draft> drafts = read(getIntent());
        if (drafts.isEmpty()) {
            say(getString(R.string.opendex_nothing), true);
            return;
        }
        TextView names = findViewById(R.id.opendex_names);
        names.setText(drafts.size() == 1 ? drafts.get(0).name()
            : getResources().getQuantityString(R.plurals.opendex_count, drafts.size(), drafts.size()));
        sender = FileSender.get(this);
        sender.send(drafts, (to, all, taken) -> ui.post(() -> taken(to, all, taken)));
        List<Uri> sources = new ArrayList<>();
        for (Draft draft : drafts) if (draft.uri() != null) sources.add(draft.uri());
        TransferService.start(this, sources);    // now: later this app is not in front any more
    }

    @Override
    protected void onDestroy() {
        if (sender != null) sender.unwatch(this);
        ui.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    // --- what is shared ---

    /** Another app wrote this, so nothing in it is taken for granted. */
    private List<Draft> read(Intent intent) {
        List<Draft> drafts = new ArrayList<>();
        String mime = intent.getType() == null ? "" : intent.getType();
        try {
            String unnamed = getString(R.string.opendex_unnamed, DateFormat.format("yyyy-MM-dd HH.mm.ss", new Date()));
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

    // --- what becomes of it ---

    private void taken(@Nullable Pair to, List<Pair> all, Set<String> taken) {
        pc = to;
        pcs = all;
        ids = taken;
        if (to == null) {
            say(getString(R.string.opendex_no_pc), false);
            offer(R.string.opendex_open, view -> {
                Intent app = getPackageManager().getLaunchIntentForPackage(getPackageName());
                if (app != null) startActivity(app);
                finish();
            });
            return;
        }
        say(getString(R.string.opendex_sending, to.name()), false);
        if (all.size() > 1) offer(R.string.opendex_other_pc, view -> another());
        sender.watch(this);
        ui.postDelayed(this::late, CHOOSE_MS);
    }

    private void another() {
        int at = 0;
        for (int i = 0; i < pcs.size(); i++) if (pcs.get(i).pc().equals(pc.pc())) at = i;
        pc = pcs.get((at + 1) % pcs.size());
        sender.aim(pc.pc(), ids);
        isClosing = false;
        ui.removeCallbacksAndMessages(null);
        say(getString(R.string.opendex_sending, pc.name()), false);
        ui.postDelayed(this::late, CHOOSE_MS);
    }

    @Override
    public void onFiles(List<Item> items, boolean busy) {
        int done = 0;
        boolean moves = false;
        boolean isFull = false;
        for (Item item : items) {
            if (!ids.contains(item.id())) continue;
            if (item.state() == State.DONE) done++;
            moves |= item.sent() > 0;
            isFull |= item.code().equals("phone_full");
        }
        boolean all = done == ids.size();
        boolean goes = moves;
        boolean full = isFull;
        ui.post(() -> {
            if (isClosing || pc == null) return;
            if (full) say(getString(R.string.opendex_phone_full), true);
            else if (all) say(getString(R.string.opendex_sent, pc.name()), true);
            else if (goes && pcs.size() == 1) say(getString(R.string.opendex_sending, pc.name()), true);
        });
    }

    /** Whether it is moving or not: the notice, and later the app, tell the rest. */
    private void late() {
        if (isClosing || pc == null) return;
        boolean isThere = pc.name().equals(LinkCore.get(this).connectedPc());
        say(getString(isThere ? R.string.opendex_sending : R.string.opendex_queued, pc.name()), true);
    }

    private void say(String words, boolean isLast) {
        title.setText(words);
        if (!isLast) return;
        isClosing = true;
        ui.postDelayed(close, CLOSE_MS);
    }

    private void offer(int words, View.OnClickListener press) {
        button.setText(words);
        button.setVisibility(View.VISIBLE);
        button.setOnClickListener(press);
    }
}
