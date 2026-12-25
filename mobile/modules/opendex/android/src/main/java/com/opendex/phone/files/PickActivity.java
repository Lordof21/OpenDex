package com.opendex.phone.files;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.text.format.DateFormat;
import android.view.View;
import androidx.annotation.Nullable;
import androidx.core.content.FileProvider;
import com.opendex.phone.files.FileSender.Draft;
import com.opendex.phone.files.FileSender.Request;
import com.opendex.phone.lib.R;
import java.io.File;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * A program on the PC waits for a file, and the user pressed "From the phone" there: take a photo, or choose something.
 * Opened by the app itself while it is in front, otherwise by the PC over adb; no other app holds the permission for it.
 */
public final class PickActivity extends SendCard {
    /** Lends a photo's empty file to the camera app. A class of its own, as another library may bring the same one. */
    public static final class Lender extends FileProvider {}

    private static final Pattern HEX_16 = Pattern.compile("[0-9a-f]{16}");
    private static final int CAMERA = 1;
    private static final int GALLERY = 2;
    private static final int FILE = 3;
    private static final String PHOTO = "photo";
    private static final long DAY_MS = 24 * 3_600_000L;

    @Nullable private Request request;
    private boolean picturesOnly;
    private boolean several;
    @Nullable private File photo;
    private long until;
    private boolean isAway;                      // in the camera or a picker
    private boolean isAnswered;

    /** {@code asked}: the message {@code pick} of the PC {@code pc}. */
    static void open(Context context, JSONObject asked, String pc) {
        context.startActivity(new Intent(context, PickActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("pick", asked.optString("pick")).putExtra("pc", pc)
            .putExtra("accept", asked.optString("accept")).putExtra("multiple", asked.optBoolean("multiple")));
    }

    @Override
    protected void onCreate(@Nullable Bundle state) {
        super.onCreate(state);
        String pick = getIntent().getStringExtra("pick");
        String pc = getIntent().getStringExtra("pc");
        if (pick == null || pc == null || !HEX_16.matcher(pick).matches() || !HEX_16.matcher(pc).matches()) {
            finish();
            return;
        }
        request = new Request(pick, pc);
        picturesOnly = "image".equals(getIntent().getStringExtra("accept"));
        several = getIntent().getBooleanExtra("multiple", false);
        if (state != null && state.getString(PHOTO) != null) photo = new File(folder(), state.getString(PHOTO));
        isAway = photo != null;
        until = SystemClock.elapsedRealtime() + FileSender.PICK_MS;
        ui.postDelayed(this::tooLate, FileSender.PICK_MS);
        say(getString(R.string.opendex_pick), false);
        findViewById(R.id.opendex_names).setVisibility(View.GONE);
        way(R.id.opendex_camera, this::takePhoto);
        way(R.id.opendex_gallery, this::openGallery);
        if (!picturesOnly) way(R.id.opendex_file, () -> away(document("*/*"), FILE));
    }

    /** The app and the PC may both have opened it. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (request != null && request.pick().equals(intent.getStringExtra("pick"))) return;
        setIntent(intent);
        photo = null;
        recreate();
    }

    /** Android may end the app while the camera has the memory. */
    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        if (photo != null) state.putString(PHOTO, photo.getName());
    }

    private void way(int button, Runnable press) {
        View view = findViewById(button);
        view.setVisibility(View.VISIBLE);
        view.setOnClickListener(pressed -> press.run());
    }

    // --- where it comes from ---

    private void takePhoto() {
        File folder = folder();
        File[] old = folder.listFiles((parent, name) ->
            System.currentTimeMillis() - new File(parent, name).lastModified() > DAY_MS);
        if (old != null) for (File file : old) file.delete();
        folder.mkdirs();
        photo = new File(folder, "IMG_" + DateFormat.format("yyyyMMdd_HHmmss", new Date()) + ".jpg");
        away(new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, lent(photo)), CAMERA);
    }

    private void openGallery() {
        Intent intent;
        if (Build.VERSION.SDK_INT >= 33) {
            intent = new Intent(MediaStore.ACTION_PICK_IMAGES);
            if (picturesOnly) intent.setType("image/*");
            if (several) {
                intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, Math.min(MOST, MediaStore.getPickImagesMaxLimit()));
            }
        } else if (picturesOnly) {
            intent = document("image/*");
        } else {
            intent = document("*/*").putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"image/*", "video/*"});
        }
        away(intent, GALLERY);
    }

    private Intent document(String type) {
        return new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type)
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, several);
    }

    private void away(Intent intent, int number) {
        try {
            startActivityForResult(intent, number);
            isAway = true;
        } catch (ActivityNotFoundException none) {
            say(getString(R.string.opendex_pick_none), false);
        }
    }

    @Override
    protected void onActivityResult(int number, int result, @Nullable Intent data) {
        super.onActivityResult(number, result, data);
        isAway = false;
        List<Draft> drafts = result == RESULT_OK ? drafts(number, data) : List.of();
        if (drafts.isEmpty()) {                  // back to the three ways, as long as the PC waits
            photo = null;
            if (SystemClock.elapsedRealtime() > until) finish();
            return;
        }
        isAnswered = true;
        findViewById(R.id.opendex_choices).setVisibility(View.GONE);
        send(drafts, request);
    }

    private List<Draft> drafts(int number, @Nullable Intent data) {
        List<Uri> sources = new ArrayList<>();
        ClipData clip = data == null ? null : data.getClipData();
        if (number == CAMERA) {
            if (photo != null && photo.length() > 0) sources.add(lent(photo));
        } else if (clip != null) {
            for (int i = 0; i < Math.min(clip.getItemCount(), MOST); i++) sources.add(clip.getItemAt(i).getUri());
        } else if (data != null) {
            sources.add(data.getData());
        }
        List<Draft> drafts = new ArrayList<>();
        for (Uri source : sources) {
            if (source == null) continue;
            String type = getContentResolver().getType(source);
            drafts.add(new Draft("file", source, unnamed(), type == null ? "" : type, ""));
        }
        return drafts;
    }

    private File folder() {
        return new File(getCacheDir(), "picked");
    }

    private Uri lent(File file) {
        return FileProvider.getUriForFile(this, getPackageName() + ".picked", file);
    }

    // --- nothing chosen ---

    private void tooLate() {
        if (!isAway) finish();
    }

    /** The PC hears that nothing comes, and its button is free again. */
    @Override
    public void finish() {
        if (request != null && !isAnswered) {
            isAnswered = true;
            FileSender.get(this).send(List.of(), request, (pc, all, ids) -> { });
        }
        super.finish();
    }
}
