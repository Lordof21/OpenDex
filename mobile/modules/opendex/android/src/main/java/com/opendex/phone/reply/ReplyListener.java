package com.opendex.phone.reply;

import android.app.ActivityOptions;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import androidx.annotation.Nullable;
import com.opendex.phone.reply.ReplyRules.Button;
import java.util.ArrayList;
import java.util.List;

/**
 * Answers a notification with the messaging app's own request, as the phone's notification shade does. Android gives that
 * only to a notification listener. It looks at the one notification it is asked for: what is posted is neither read, kept
 * nor passed on, so the two methods for it are not overridden.
 */
public final class ReplyListener extends NotificationListenerService {
    private static final String TAG = "OpenDeXReply";
    private static final long BIND_MS = 3_000;

    private static final Object LOCK = new Object();
    private static final ReplyRules rules = new ReplyRules();
    @Nullable private static ReplyListener bound;      // guarded by LOCK

    @Override
    public void onListenerConnected() {
        synchronized (LOCK) {
            bound = this;
            LOCK.notifyAll();
        }
    }

    @Override
    public void onListenerDisconnected() {
        synchronized (LOCK) {
            if (bound == this) bound = null;
        }
    }

    /** Whether answers can be sent now. When not, Android is asked to start the listener, and the caller looks again later. */
    public static boolean ready(Context context) {
        synchronized (LOCK) {
            ComponentName name = new ComponentName(context, ReplyListener.class);
            if (bound == null && granted(context, name)) requestRebind(name);
            return bound != null;
        }
    }

    /**
     * Sends {@code text} to the chat of the notification {@code key}. {@code number} names this one answer: asked twice,
     * it is sent once. Answers wait for each other, in the order in which they were written.
     *
     * @return null once the messaging app has the text, which is not yet that it was delivered; otherwise why not
     */
    @Nullable
    public static synchronized String reply(
            Context context, String key, String chatId, String chat, String text, String number) {
        String before = rules.seen(number);
        if (before != null) return before.equals(ReplyRules.SENT) ? null : before;
        String code = tryReply(context, key, chatId, chat, text, number);
        // Only what was tried is remembered: after "phone locked" the same text may be sent again.
        if (rules.seen(number) != null) rules.record(number, code == null ? ReplyRules.SENT : code);
        Log.i(TAG, text.length() + " characters: " + (code == null ? "sent" : code));
        return code;
    }

    @Nullable
    private static String tryReply(
            Context context, String key, String chatId, String chat, String text, String number) {
        ComponentName name = new ComponentName(context, ReplyListener.class);
        if (!granted(context, name)) return "reply_off";
        ReplyListener listener = ensureBound(name);
        if (listener == null) return "listener_not_connected";
        Notification notification = listener.find(key);
        if (notification == null) return "notification_not_found";
        Bundle extras = notification.extras;
        String present = ReplyRules.chat(
            extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE), extras.getCharSequence(Notification.EXTRA_TITLE));
        if (!ReplyRules.sameChat(chatId, chat, notification.getShortcutId(), present)) return "conversation_changed";
        Notification.Action action = answering(notification);
        if (action == null) return "no_reply_action";
        if (Build.VERSION.SDK_INT >= 31 && action.isAuthenticationRequired()
                && context.getSystemService(KeyguardManager.class).isDeviceLocked()) {
            return "phone_locked";
        }
        rules.record(number, ReplyRules.UNKNOWN);
        return listener.send(action, text);
    }

    private static boolean granted(Context context, ComponentName name) {
        return context.getSystemService(NotificationManager.class).isNotificationListenerAccessGranted(name);
    }

    /** Android binds the service by itself; some phones only after they are asked. */
    @Nullable
    private static ReplyListener ensureBound(ComponentName name) {
        synchronized (LOCK) {
            if (bound != null) return bound;
            requestRebind(name);
            long end = SystemClock.uptimeMillis() + BIND_MS;
            try {
                for (long left = BIND_MS; bound == null && left > 0; left = end - SystemClock.uptimeMillis()) LOCK.wait(left);
            } catch (InterruptedException stopped) {
                Thread.currentThread().interrupt();
            }
            return bound;
        }
    }

    @Nullable
    private Notification find(String key) {
        StatusBarNotification[] found = getActiveNotifications(new String[] {key});
        if (found == null) return null;
        for (StatusBarNotification one : found) {
            if (one != null && key.equals(one.getKey())) return one.getNotification();
        }
        return null;
    }

    @Nullable
    private static Notification.Action answering(Notification notification) {
        if (notification.actions == null) return null;
        List<Button> buttons = new ArrayList<>();
        for (Notification.Action action : notification.actions) {
            boolean takesText = false;
            RemoteInput[] fields = action.getRemoteInputs();
            for (int i = 0; fields != null && i < fields.length; i++) takesText |= fields[i].getAllowFreeFormInput();
            buttons.add(new Button(takesText, action.actionIntent != null, action.getSemanticAction()));
        }
        int index = ReplyRules.pick(buttons);
        return index < 0 ? null : notification.actions[index];
    }

    /**
     * The request is used as it came with the notification. One made anew would lose what the system tied to it: the right
     * to start the messaging app from the background.
     */
    @Nullable
    private String send(Notification.Action action, String text) {
        RemoteInput[] fields = action.getRemoteInputs();
        Bundle written = new Bundle();
        for (RemoteInput field : fields) {
            if (field.getAllowFreeFormInput()) written.putCharSequence(field.getResultKey(), text);
        }
        Intent filled = new Intent().addFlags(Intent.FLAG_RECEIVER_FOREGROUND);
        RemoteInput.addResultsToIntent(fields, filled, written);
        RemoteInput.setResultsSource(filled, RemoteInput.SOURCE_FREE_FORM_INPUT);
        try {
            action.actionIntent.send(this, 0, filled, null, null, null, startAllowed());
            return null;
        } catch (PendingIntent.CanceledException gone) {
            return "withdrawn";
        } catch (RuntimeException refused) {   // the system's own refusals are not declared
            Log.w(TAG, "not sent: " + refused.getClass().getSimpleName());
            return "send_failed";
        }
    }

    /** From Android 14 on, whoever sends a request says that it may open the app from the background. */
    @SuppressWarnings("deprecation")       // the finer choices begin with Android 16
    @Nullable
    private static Bundle startAllowed() {
        if (Build.VERSION.SDK_INT < 34) return null;
        return ActivityOptions.makeBasic()
            .setPendingIntentBackgroundActivityStartMode(ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED)
            .toBundle();
    }
}
