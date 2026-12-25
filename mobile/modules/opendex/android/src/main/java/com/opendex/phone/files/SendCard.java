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
import com.opendex.phone.files.FileSender.Draft;
import com.opendex.phone.files.FileSender.Request;
import com.opendex.phone.files.Item.State;
import com.opendex.phone.lib.R;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.link.PairStore.Pair;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Set;

/**
 * A small card over whatever is on the screen: it says what becomes of the files and goes away. The app itself does not
 * open, and the user stays where they are.
 */
abstract class SendCard extends Activity implements FileSender.Watcher {
    static final int MOST = 50;
    private static final long CLOSE_MS = 1_500;
    /** To change the PC; and a little longer than the sender looks for one. */
    private static final long CHOOSE_MS = 3_500;

    final Handler ui = new Handler(Looper.getMainLooper());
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
        sender = FileSender.get(this);
    }

    @Override
    protected void onDestroy() {
        sender.unwatch(this);
        ui.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    /** At least one. From here on the card is on its own. */
    final void send(List<Draft> drafts, @Nullable Request request) {
        TextView names = findViewById(R.id.opendex_names);
        names.setText(drafts.size() == 1 ? drafts.get(0).name()
            : getResources().getQuantityString(R.plurals.opendex_count, drafts.size(), drafts.size()));
        sender.send(drafts, request, (to, all, taken) -> ui.post(() -> taken(to, all, taken)));
        List<Uri> sources = new ArrayList<>();
        for (Draft draft : drafts) if (draft.uri() != null) sources.add(draft.uri());
        TransferService.start(this, sources);    // now: later this app is not in front any more
    }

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

    /** For a file whose app does not say what it is called. */
    final String unnamed() {
        return getString(R.string.opendex_unnamed, DateFormat.format("yyyy-MM-dd HH.mm.ss", new Date()));
    }

    final void say(String words, boolean isLast) {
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
