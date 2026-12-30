package com.opendex.tools;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.ComponentName;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.HandlerThread;
import android.os.Looper;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.reflect.Method;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Notifications pushed by NotificationManager instead of the backend polling `dumpsys notification --noredact` (every
 * 2.5 s plus on every logcat event — the heaviest thing OpenDeX did to the phone).
 *
 * The daemon registers itself as a SYSTEM notification listener ({@code registerAsSystemService}, what SystemUI does):
 * allowed for callers holding STATUS_BAR_SERVICE, which the shell has. No app, no user-granted listener access. The
 * framework class does all the version-specific binder work; this subclass only turns its callbacks into events:
 *   notification_posted  {item}                  a new or updated notification
 *   notification_removed {key, package, reason}
 *   notifications_update {ok, items:[…]}         the full list: on (re)connect, to every new client, on request
 * Callbacks arrive on our own HandlerThread (the framework posts them to the context's "main" looper — the daemon's
 * main thread runs the accept loop, so the context hands out this thread's looper instead).
 */
final class NotificationEvents extends NotificationListenerService {

    private static final int USER_ALL = -1;
    private static final int MAX_TEXT = 5000;
    private static final int MAX_LINES = 20;
    private static final int MAX_CHOICES = 3;
    private static final int MAX_LABEL = 60;
    private static final ComponentName COMPONENT =
            new ComponentName(ShellContext.PACKAGE, "com.opendex.tools.NotificationEvents");

    private static NotificationEvents instance;
    private static HandlerThread thread;
    private static volatile boolean connected;
    private static volatile String lastError;

    private final ScheduledExecutorService scheduler;
    private final AtomicBoolean snapshotPending = new AtomicBoolean();

    private NotificationEvents(ScheduledExecutorService scheduler) {
        this.scheduler = scheduler;
    }

    static boolean isConnected() {
        return connected;
    }

    static Context listenerContext(Context base, Looper looper) {
        // app_process has no app manifest. The synthetic system context reports a legacy
        // target SDK, so NotificationListenerService tries to rebuild pre-N RemoteViews
        // in other apps' contexts. That requires an attached ActivityThread on Android 17.
        // We consume the modern notification fields and never inflate those views.
        ApplicationInfo info = new ApplicationInfo(base.getApplicationInfo());
        info.targetSdkVersion = Build.VERSION.SDK_INT;
        return new ContextWrapper(base) {
            @Override
            public ApplicationInfo getApplicationInfo() {
                return info;
            }

            @Override
            public Looper getMainLooper() {
                return looper;
            }
        };
    }

    static synchronized void start(ScheduledExecutorService scheduler) {
        if (instance != null) return;
        try {
            Context base = SystemContext.get();
            if (base == null) throw new IllegalStateException("no system context: " + SystemContext.lastError());
            thread = new HandlerThread("OpenDex-Notifications");
            thread.setDaemon(true);
            thread.start();
            final Looper looper = thread.getLooper();
            Context ctx = listenerContext(base, looper);
            NotificationEvents listener = new NotificationEvents(scheduler);
            Method register = NotificationListenerService.class.getMethod(
                    "registerAsSystemService", Context.class, ComponentName.class, int.class);
            try {
                register.invoke(listener, ctx, COMPONENT, USER_ALL); // every profile, as SystemUI listens
            } catch (java.lang.reflect.InvocationTargetException e) {
                Log.warn("NotificationEvents", "USER_ALL refused (" + Json.reason(e.getCause()) + "), listening as user 0");
                register.invoke(listener, ctx, COMPONENT, 0);
            }
            instance = listener;
            lastError = null;
            Log.info("NotificationEvents", "system notification listener registered (push mode)");
        } catch (Throwable t) {
            Throwable cause = t instanceof java.lang.reflect.InvocationTargetException && t.getCause() != null ? t.getCause() : t;
            lastError = Json.reason(cause);
            Log.warn("NotificationEvents", "listener unavailable, the backend keeps polling: " + lastError);
            if (thread != null) thread.quitSafely();
            thread = null;
        }
    }

    static synchronized void stop() {
        if (instance == null) return;
        try {
            NotificationListenerService.class.getMethod("unregisterAsSystemService").invoke(instance);
        } catch (Throwable ignored) {}
        instance = null;
        connected = false;
        if (thread != null) thread.quitSafely();
        thread = null;
    }

    // ---------------------------------------------------------------- listener callbacks (on our HandlerThread)

    @Override
    public void onListenerConnected() {
        connected = true;
        Log.info("NotificationEvents", "listener connected");
        scheduleSnapshot();
    }

    @Override
    public void onListenerDisconnected() {
        connected = false;
        Log.warn("NotificationEvents", "listener disconnected by the system");
        OpenDexDaemon.broadcastEvent(Json.obj("type", "notifications_update", "ok", false, "error", "listener_disconnected"));
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn, RankingMap rankingMap) {
        JSONObject item = itemJson(sbn, rankingMap);
        if (item != null) OpenDexDaemon.broadcastEvent(Json.obj("type", "notification_posted", "item", item));
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn, RankingMap rankingMap, int reason) {
        if (sbn == null) return;
        OpenDexDaemon.broadcastEvent(Json.obj(
                "type", "notification_removed", "key", sbn.getKey(), "package", sbn.getPackageName(), "reason", reason));
    }

    /** Coalesces connect bursts into one full snapshot, built off the binder/handler thread. */
    private void scheduleSnapshot() {
        if (!snapshotPending.compareAndSet(false, true)) return;
        try {
            scheduler.schedule(() -> {
                snapshotPending.set(false);
                OpenDexDaemon.broadcastEvent(snapshotJson());
            }, 100, TimeUnit.MILLISECONDS);
        } catch (Throwable t) {
            snapshotPending.set(false);
        }
    }

    // ---------------------------------------------------------------- snapshot

    /** notifications_update: every active notification, or {ok:false, error} when the listener is not live. */
    static JSONObject snapshotJson() {
        NotificationEvents listener = instance;
        if (listener == null || !connected) {
            return Json.obj("type", "notifications_update", "ok", false,
                    "error", lastError != null ? lastError : "listener_not_connected");
        }
        try {
            StatusBarNotification[] active = listener.getActiveNotifications();
            if (active == null) return Json.obj("type", "notifications_update", "ok", false, "error", "list_unavailable");
            RankingMap ranking = listener.getCurrentRanking();
            JSONArray items = new JSONArray();
            for (StatusBarNotification sbn : active) {
                JSONObject item = itemJson(sbn, ranking);
                if (item != null) items.put(item);
            }
            return Json.obj("type", "notifications_update", "ok", true, "items", items);
        } catch (Throwable t) {
            return Json.error("notifications_update", t);
        }
    }

    // ---------------------------------------------------------------- serialization

    /**
     * The fields the backend's notification model reads (the same ones it parsed out of `dumpsys notification
     * --noredact`), plus the launch intent the backend used to dig out of `dumpsys activity intents`. Every read is
     * guarded: an app's own Parcelable in the extras must cost that field, never the whole item.
     */
    static JSONObject itemJson(StatusBarNotification sbn, RankingMap rankingMap) {
        if (sbn == null) return null;
        Notification n = sbn.getNotification();
        if (n == null) return null;
        JSONObject item = Json.obj(
                "key", sbn.getKey(),
                "package", sbn.getPackageName(),
                "id", sbn.getId(),
                "tag", sbn.getTag(),
                "uid", sbn.getUid(),
                "user", userId(sbn),
                "post_time", sbn.getPostTime(),
                "when", n.when,
                "flags", n.flags,
                "category", n.category,
                "group_summary", (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0);
        try { Json.put(item, "shortcut", n.getShortcutId()); } catch (Throwable ignored) {}
        String ringing = ringing(n);
        if (ringing != null) Json.put(item, "ringing", ringing);
        if (rankingMap != null) {
            try {
                Ranking r = new Ranking();
                if (rankingMap.getRanking(sbn.getKey(), r)) {
                    Json.put(item, "importance", r.getImportance());
                    if (!r.matchesInterruptionFilter()) Json.put(item, "dnd", true);
                    // A dialer's and a clock's channel is often silent because the app plays the ringtone itself.
                    android.app.NotificationChannel channel = r.getChannel();
                    if (ringing == null && channel != null && channel.getSound() == null) Json.put(item, "silent", true);
                }
            } catch (Throwable ignored) {}
        }
        Bundle extras = n.extras;
        progress(item, extras);
        String template = text(extras, Notification.EXTRA_TEMPLATE);
        Json.put(item, "template", template);
        Json.put(item, "title", text(extras, Notification.EXTRA_TITLE));
        Json.put(item, "text", text(extras, Notification.EXTRA_TEXT));
        Json.put(item, "big_text", text(extras, Notification.EXTRA_BIG_TEXT));
        Json.put(item, "sub_text", text(extras, Notification.EXTRA_SUB_TEXT));
        Json.put(item, "summary_text", text(extras, Notification.EXTRA_SUMMARY_TEXT));
        Json.put(item, "info_text", text(extras, Notification.EXTRA_INFO_TEXT));
        Json.put(item, "ticker", clip(n.tickerText));
        Json.put(item, "lines", lines(extras));
        Json.put(item, "actions", actions(n));
        try {
            JSONObject reply = replyInfo(n);
            if (reply != null) {
                Json.put(item, "reply", reply);
                Json.put(item, "chat", ReplyFacts.chat(
                        text(extras, Notification.EXTRA_CONVERSATION_TITLE), text(extras, Notification.EXTRA_TITLE)));
            }
        } catch (Throwable ignored) {}
        boolean media = template != null && template.contains("MediaStyle");
        try { media |= extras != null && extras.containsKey(Notification.EXTRA_MEDIA_SESSION); } catch (Throwable ignored) {}
        Json.put(item, "media", media || Notification.CATEGORY_TRANSPORT.equals(n.category));
        Json.put(item, "content_intent", launchIntent(n.contentIntent));
        String web = webUrl(n.contentIntent, sbn.getPackageName());
        if (web != null) Json.put(item, "web_url", web);
        return item;
    }

    /**
     * "call" while the notification announces a call that is ringing, "alarm" while it announces an alarm or timer that is
     * going off, else null. A call notification stays for the whole conversation: CallStyle says which it is (callType 1 =
     * incoming), an older one rings while it still asks for the full screen.
     */
    private static String ringing(Notification n) {
        try {
            if (Notification.CATEGORY_CALL.equals(n.category)) {
                int type = n.extras != null ? n.extras.getInt("android.callType", 0) : 0;
                if (type == 1) return "call";
                if (type != 0) return null;
                return n.fullScreenIntent != null ? "call" : null;
            }
            if (Notification.CATEGORY_ALARM.equals(n.category) && n.fullScreenIntent != null) return "alarm";
        } catch (Throwable ignored) {}
        return null;
    }

    private static void progress(JSONObject item, Bundle extras) {
        if (extras == null) return;
        try {
            int max = extras.getInt(Notification.EXTRA_PROGRESS_MAX, 0);
            boolean indeterminate = extras.getBoolean(Notification.EXTRA_PROGRESS_INDETERMINATE, false);
            if (max <= 0 && !indeterminate) return;
            Json.put(item, "progress", extras.getInt(Notification.EXTRA_PROGRESS, 0));
            Json.put(item, "progress_max", max);
            Json.put(item, "progress_indeterminate", indeterminate);
        } catch (Throwable ignored) {}
    }

    /**
     * The live notification with this key (its real contentIntent included), or null: the listener is not connected, or the
     * notification is already gone. Asks the framework for just that key instead of walking the whole shade.
     */
    static StatusBarNotification findNotification(String key) {
        NotificationEvents listener = instance;
        if (key == null || key.isEmpty() || listener == null || !connected) return null;
        try {
            StatusBarNotification[] hit = listener.getActiveNotifications(new String[] {key});
            if (hit != null) {
                for (StatusBarNotification sbn : hit) {
                    if (sbn != null && key.equals(sbn.getKey())) return sbn;
                }
            }
            StatusBarNotification[] all = listener.getActiveNotifications();
            if (all != null) {
                for (StatusBarNotification sbn : all) {
                    if (sbn != null && (key.equals(sbn.getKey()) || (sbn.getKey() != null && sbn.getKey().contains(key)))) {
                        return sbn;
                    }
                }
            }
        } catch (Throwable ignored) {}
        return null;
    }

    /**
     * Dismisses the notification with this key, as swiping it away would, and with the last message of a group its summary too.
     * A listener's own `cancelNotifications` does this for any app's notification and has kept its signature, unlike
     * IStatusBarService.onNotificationClear (6 parameters on Android 16, 7 on 17).
     *
     * @return null when there is no connected listener (the caller tries another way), otherwise whether it is gone — false for
     *         one Android does not let be dismissed.
     */
    static Boolean dismiss(String key) {
        NotificationEvents listener = instance;
        if (key == null || key.isEmpty() || listener == null || !connected) return null;
        try {
            StatusBarNotification[] active = listener.getActiveNotifications();
            if (active == null) return null;
            StatusBarNotification target = null;
            for (StatusBarNotification sbn : active) {
                if (sbn != null && key.equals(sbn.getKey())) target = sbn;
            }
            if (target == null) return true;
            java.util.List<String> keys = new java.util.ArrayList<>();
            keys.add(key);
            if (!isSummary(target)) {
                String summary = null;
                boolean othersLeft = false;
                for (StatusBarNotification sbn : active) {
                    if (sbn == null || key.equals(sbn.getKey()) || !target.getGroupKey().equals(sbn.getGroupKey())) continue;
                    if (isSummary(sbn)) summary = sbn.getKey();
                    else othersLeft = true;
                }
                if (summary != null && !othersLeft) keys.add(summary);
            }
            listener.cancelNotifications(keys.toArray(new String[0]));
            // NotificationManager cancels on its own thread: give it a moment before saying what happened.
            for (int i = 0; i < 12; i++) {
                if (!isActive(listener, key)) return true;
                Thread.sleep(60);
            }
            return false;
        } catch (Throwable t) {
            Log.warn("NotificationEvents", "dismiss failed: " + Json.reason(t));
            return null;
        }
    }

    private static boolean isSummary(StatusBarNotification sbn) {
        Notification n = sbn.getNotification();
        return n != null && (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0;
    }

    private static boolean isActive(NotificationEvents listener, String key) {
        StatusBarNotification[] hit = listener.getActiveNotifications(new String[] {key});
        if (hit == null) return false;
        for (StatusBarNotification sbn : hit) {
            if (sbn != null && key.equals(sbn.getKey())) return true;
        }
        return false;
    }

    static int userId(StatusBarNotification sbn) {
        try {
            return (Integer) StatusBarNotification.class.getMethod("getUserId").invoke(sbn);
        } catch (Throwable t) {
            return sbn.getUser() != null ? sbn.getUser().hashCode() : 0; // UserHandle.hashCode() is its id
        }
    }

    private static String text(Bundle extras, String key) {
        if (extras == null) return null;
        try {
            Object v = extras.get(key);
            return v == null ? null : clip(v instanceof CharSequence ? (CharSequence) v : String.valueOf(v));
        } catch (Throwable t) {
            return null;
        }
    }

    private static String clip(CharSequence cs) {
        if (cs == null) return null;
        String s = cs.toString();
        return s.length() > MAX_TEXT ? s.substring(0, MAX_TEXT) : s;
    }

    private static JSONArray lines(Bundle extras) {
        JSONArray out = new JSONArray();
        if (extras == null) return out;
        try {
            CharSequence[] lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            if (lines == null) return out;
            for (int i = 0; i < lines.length && i < MAX_LINES; i++) {
                if (lines[i] != null) out.put(clip(lines[i]));
            }
        } catch (Throwable ignored) {}
        return out;
    }

    private static JSONArray actions(Notification n) {
        JSONArray out = new JSONArray();
        if (n.actions == null) return out;
        for (Notification.Action a : n.actions) {
            out.put(a != null && a.title != null ? clip(a.title) : "");
        }
        return out;
    }

    /**
     * How this notification is answered in writing, or null: {index, label, choices, auth}. Sending is the phone app's work
     * (reply/ReplyListener.java there), because a messaging app may ignore an answer that comes from the shell. A group's
     * summary stands for several chats, so it has no answer.
     */
    private static JSONObject replyInfo(Notification n) {
        if (n.actions == null || (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return null;
        int count = n.actions.length;
        RemoteInput[] fields = new RemoteInput[count];
        boolean[] takesText = new boolean[count];
        boolean[] sends = new boolean[count];
        int[] meaning = new int[count];
        for (int i = 0; i < count; i++) {
            Notification.Action action = n.actions[i];
            if (action == null) continue;
            RemoteInput[] inputs = action.getRemoteInputs();
            for (int k = 0; inputs != null && k < inputs.length && fields[i] == null; k++) {
                if (inputs[k].getAllowFreeFormInput()) fields[i] = inputs[k];
            }
            takesText[i] = fields[i] != null;
            sends[i] = action.actionIntent != null;
            meaning[i] = action.getSemanticAction();
        }
        int index = ReplyFacts.pick(takesText, sends, meaning);
        if (index < 0) return null;
        RemoteInput field = fields[index];
        JSONArray choices = new JSONArray();
        CharSequence[] offered = field.getChoices();
        for (int i = 0; offered != null && i < offered.length && choices.length() < MAX_CHOICES; i++) {
            if (offered[i] != null && offered[i].length() > 0) choices.put(ReplyFacts.clip(offered[i], MAX_LABEL));
        }
        return Json.obj(
                "index", index,
                "label", field.getLabel() == null ? "" : ReplyFacts.clip(field.getLabel(), MAX_LABEL),
                "choices", choices,
                "auth", Build.VERSION.SDK_INT >= 31 && n.actions[index].isAuthenticationRequired());
    }

    /**
     * The content intent as `dumpsys activity intents` prints a PendingIntentRecord's requestIntent
     * ({@code Intent.toShortString(false, true, true, false)}): the backend turns it into `am start` arguments with the
     * parser it already has. GET_INTENT_SENDER_INTENT is granted to shell. Null when there is none / unreadable.
     */
    /**
     * The web page the notification stands for (see {@link WebLinks}): only the ONE chosen https address leaves the phone, never
     * the intent's other extras (a payload may carry message text). Null when there is none, or the app does not open it itself.
     */
    private static String webUrl(PendingIntent pi, String pkg) {
        if (pi == null) return null;
        try {
            Intent intent = (Intent) PendingIntent.class.getMethod("getIntent").invoke(pi);
            return WebLinks.of(SystemContext.get(), pkg, intent);
        } catch (Throwable t) {
            return null;
        }
    }

    private static String launchIntent(PendingIntent pi) {
        if (pi == null) return null;
        try {
            Intent intent = (Intent) PendingIntent.class.getMethod("getIntent").invoke(pi);
            if (intent == null) return null;
            return (String) Intent.class.getMethod("toShortString", boolean.class, boolean.class, boolean.class, boolean.class)
                    .invoke(intent, false, true, true, false);
        } catch (Throwable t) {
            return null;
        }
    }
}
