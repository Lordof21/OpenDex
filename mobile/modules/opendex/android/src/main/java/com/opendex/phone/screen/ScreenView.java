package com.opendex.phone.screen;

import android.animation.ValueAnimator;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.graphics.Region;
import android.view.MotionEvent;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.ViewGroup;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.link.Wire;
import com.opendex.phone.link.Wire.Cursor;
import com.opendex.phone.pad.Haptics;
import com.opendex.phone.pad.PadEvents;
import com.opendex.phone.pad.PadInput;
import com.opendex.phone.system.Fingers;
import com.opendex.phone.system.ViewEvents;
import java.util.concurrent.atomic.AtomicReference;

/**
 * The PC's live picture and the fingers on it. As a mouse all of the view is a pad, also where the picture does not
 * reach; as a touch screen only the picture is, and each finger lands where it is seen to land.
 */
public final class ScreenView extends ViewGroup implements SurfaceHolder.Callback, VideoPlayer.Listener {
    private static final double WHOLE = 65_535;
    private static final double AT_ONCE = 2;    // what a press on the button enlarges by
    private static final long GROW_MS = 200;
    private static final float REST_DP = 14;

    final PadInput input;
    private final PadEvents events;

    private final LinkCore link;
    private final SurfaceView picture;
    private final PointerView pointer;
    private final PicturePlace place = new PicturePlace();
    private final TouchMapper fingers = new TouchMapper(place);
    private final GlassGrip grip;
    private final Haptics haptics;
    @Nullable private ValueAnimator growing;
    private int asked;                         // the last press on the button
    private int told = 10;                     // tenths of the enlargement that the screen knows
    private final AtomicReference<Cursor> arrived = new AtomicReference<>();
    private final Runnable pointerMoved = this::pointerMoved;

    private int view;
    @Nullable private VideoPlayer player;
    @Nullable private Surface surface;
    private int pictureWidth;
    private int pictureHeight;
    @Nullable private Cursor cursor;
    private boolean isLens;
    private boolean isTouch;
    private boolean isMirrored;                // the running touch comes from a PC that shows this phone
    private boolean isUsable;
    private boolean isChanging;                // what the finger would touch is about to be somewhere else
    private boolean isHeld;

    ScreenView(Context context, LinkCore link) {
        super(context);
        this.link = link;
        events = new PadEvents(this) {
            @Override
            public boolean padPinch(double ratio) {
                zoom(ratio);
                return true;
            }
        };
        haptics = new Haptics(context);
        grip = new GlassGrip(REST_DP * getResources().getDisplayMetrics().density);
        input = new PadInput(getResources().getDisplayMetrics(), haptics, link, events);
        picture = new SurfaceView(context);
        picture.setPivotX(0);
        picture.setPivotY(0);
        picture.getHolder().addCallback(this);
        pointer = new PointerView(context);
        addView(picture);
        addView(pointer);
    }

    @Override
    protected void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        input.cancel();
        cancelFingers();
        input.measure(getResources().getDisplayMetrics());
        grip.setSlop(REST_DP * getResources().getDisplayMetrics().density);
    }

    // --- properties ---

    /** The number that the PC has given its picture; 0 ends it and leaves the last frame. */
    void setView(int next) {
        if (next == view) return;
        stop();
        view = next;
        if (next == 0) return;
        player = new VideoPlayer(link, next, this);
        player.setSurface(surface);
        link.followPointer(this::onPointer);
    }

    void setTouch(boolean on) {
        if (on == isTouch) return;
        input.cancel();
        cancelFingers();
        isTouch = on;
        drawPointer();
    }

    /** A small piece of the picture, large, around the pointer. */
    void setFollow(boolean on) {
        isLens = on;
        place.setLens(on);
        clip();
        arrange();
    }

    /** Another number than the last one: all of the picture when it is enlarged, else twice as large. */
    void setGlass(int press) {
        if (press == asked) return;
        asked = press;
        if (!place.isKnown()) return;
        if (growing != null) growing.cancel();
        double from = place.scale();
        double to = from > 1.01 ? 1 : AT_ONCE;
        growing = ValueAnimator.ofFloat(0, 1).setDuration(GROW_MS);
        growing.addUpdateListener(now -> zoom(from * Math.pow(to / from, now.getAnimatedFraction()) / place.scale()));
        growing.start();
    }

    void setUsable(boolean on) {
        isUsable = on;
        if (!on) cancelFingers();
    }

    private void stop() {
        link.followPointer(null);
        cancelFingers();
        if (player != null) player.close();
        player = null;
        cursor = null;
        drawPointer();
    }

    // --- the picture ---

    @Override
    public void surfaceCreated(@NonNull SurfaceHolder holder) {
        surface = holder.getSurface();
        if (player != null) player.setSurface(surface);
    }

    @Override
    public void surfaceChanged(@NonNull SurfaceHolder holder, int format, int width, int height) {}

    @Override
    public void surfaceDestroyed(@NonNull SurfaceHolder holder) {
        surface = null;
        if (player != null) player.setSurface(null);
    }

    @Override
    public void changing() {
        cancelFingers();
        isChanging = true;
    }

    @Override
    public void changed(int width, int height) {
        isChanging = false;
        pictureWidth = width;
        pictureHeight = height;
        arrange();
        ViewEvents.emit(this, "topFirstFrame");
    }

    @Override
    public void failed(String code) {
        stop();
        ViewEvents.emit(this, "topViewError", "code", code);
    }

    /** The children's places are only this class's business, and React Native asks nobody for a layout anew. */
    @Override
    protected void onLayout(boolean changed, int left, int top, int right, int bottom) {}

    @Override
    protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
        super.onSizeChanged(width, height, oldWidth, oldHeight);
        input.resized(width, height);
        cancelFingers();
        clip();
        arrange();
    }

    /** A lens is smaller than the screen, and its picture reaches past it on every side. */
    private void clip() {
        setClipBounds(isLens ? new Rect(0, 0, getWidth(), getHeight()) : null);
    }

    /** The system would leave out the window wherever the picture is, so also beside the lens. */
    @Override
    public boolean gatherTransparentRegion(@Nullable Region region) {
        return isLens || super.gatherTransparentRegion(region);
    }

    private void arrange() {
        if (getWidth() == 0 || getHeight() == 0) return;
        if (pictureWidth == 0) {               // no surface comes to be without a size
            picture.layout(0, 0, getWidth(), getHeight());
            return;
        }
        place.fit(getWidth(), getHeight(), pictureWidth, pictureHeight);
        if (cursor != null && cursor.visible()) place.follow(cursor.x() / WHOLE, cursor.y() / WHOLE);
        picture.layout(0, 0, (int) Math.round(place.wholeWidth()), (int) Math.round(place.wholeHeight()));
        move();
    }

    /** By a transformation, which follows the frame that the rest of the screen is drawn in; the surface stays. */
    private void move() {
        picture.setScaleX((float) place.scale());
        picture.setScaleY((float) place.scale());
        picture.setTranslationX((float) place.left());
        picture.setTranslationY((float) place.top());
        drawPointer();
        int tenths = isLens ? 10 : (int) Math.round(place.scale() * 10);
        if (tenths == told) return;
        told = tenths;
        events.padGesture("glass_" + tenths);
    }

    private void zoom(double ratio) {
        if (!place.isKnown()) return;
        boolean isSeen = cursor != null && cursor.visible();
        double x = isSeen ? cursor.x() / WHOLE : (getWidth() / 2.0 - place.left()) / place.width();
        double y = isSeen ? cursor.y() / WHOLE : (getHeight() / 2.0 - place.top()) / place.height();
        place.zoomBy(ratio, x, y);
        move();
    }

    // --- the pointer ---

    /** On a thread of the line, up to sixty times a second. Only the newest place counts. */
    private void onPointer(Cursor next) {
        if (arrived.getAndSet(next) == null) post(pointerMoved);
    }

    private void pointerMoved() {
        Cursor next = arrived.getAndSet(null);
        if (next == null || player == null || !next.isAfter(cursor)) return;
        cursor = next;
        if (place.scale() > 1 && next.visible()) {
            place.follow(next.x() / WHOLE, next.y() / WHOLE);
            move();
        } else {
            drawPointer();
        }
    }

    private void drawPointer() {
        if (isTouch || cursor == null || !cursor.visible() || !place.isKnown()) {
            pointer.setVisibility(INVISIBLE);
            return;
        }
        pointer.show(cursor, place.left() + cursor.x() / WHOLE * place.width(),
            place.top() + cursor.y() / WHOLE * place.height());
    }

    // --- fingers ---

    @Override
    public boolean onInterceptTouchEvent(MotionEvent event) {
        return true;
    }

    @SuppressLint("ClickableViewAccessibility")   // a screen reader has the list of windows, and the pad's own actions
    @Override
    public boolean onTouchEvent(MotionEvent event) {
        Fingers.claim(this, event);
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN) isMirrored = Fingers.areFromAPc(event);
        if (isGlass(event)) return true;
        if (isTouch && isMirrored) onMirrored(event);
        else if (isTouch) onFingers(event);
        else input.onMotion(event);
        return true;
    }

    /** Whether this event is about the picture on this phone, and not about what is in it. */
    private boolean isGlass(MotionEvent event) {
        int action = event.getActionMasked();
        int index = event.getActionIndex();
        boolean was = grip.isActive();
        switch (action) {
            case MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
                if (action == MotionEvent.ACTION_DOWN) grip.forget();
                if (isLens || !place.isKnown()) return false;
                if (grip.down(event.getPointerId(index), event.getX(index), event.getY(index), event.getEventTime())) {
                    input.cancel();            // what they have begun on the PC ends here
                    cancelFingers();
                    haptics.play("start");
                    events.padGesture("glass");
                }
                return grip.isActive();
            }
            case MotionEvent.ACTION_MOVE -> {
                for (int i = 0; i < event.getPointerCount(); i++) {
                    grip.move(event.getPointerId(i), event.getX(i), event.getY(i));
                }
                grip.moved();
                if (!was) return false;
                place.drag(grip.ratio, grip.x, grip.y, grip.dx, grip.dy);
                move();
            }
            case MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_UP -> grip.up(event.getPointerId(index));
            default -> grip.forget();
        }
        return was;
    }

    /** See PadInput: the PC's own pointer must not come back to it. */
    private void onMirrored(MotionEvent event) {
        if (event.getActionMasked() != MotionEvent.ACTION_DOWN) return;
        cancelFingers();
        events.padNotice("mirrored");
    }

    private void onFingers(MotionEvent event) {
        int action = event.getActionMasked();
        int index = event.getActionIndex();
        boolean isPalm = (event.getFlags() & MotionEvent.FLAG_CANCELED) != 0;
        if (action == MotionEvent.ACTION_CANCEL || action == MotionEvent.ACTION_DOWN || isPalm) cancelFingers();
        switch (action) {
            case MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
                if (!isUsable || isChanging) return;
                if (!fingers.down(event.getPointerId(index), event.getX(index), event.getY(index))) return;
            }
            case MotionEvent.ACTION_MOVE -> {
                if (!fingers.isTouched()) return;
                for (int i = 0; i < event.getPointerCount(); i++) {
                    fingers.move(event.getPointerId(i), event.getX(i), event.getY(i));
                }
            }
            case MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_UP -> {
                if (!fingers.up(event.getPointerId(index))) return;
            }
            default -> {
                return;
            }
        }
        sendFingers();
    }

    private void cancelFingers() {
        if (fingers.cancel()) sendFingers();
    }

    private void sendFingers() {
        fingers.next();
        if (player != null) {
            byte[] frame = new byte[Wire.PACKET];
            int length = Wire.touch(
                frame, view, player.shown(), fingers.count, fingers.ids, fingers.phases, fingers.xs, fingers.ys);
            link.sendTouch(frame, length, fingers.isMove());
        }
        if (fingers.isTouched() == isHeld) return;
        isHeld = !isHeld;
        link.holdBeat(isHeld);
    }

    // --- the view's life ---

    @Override
    protected void onDetachedFromWindow() {
        if (growing != null) growing.cancel();
        input.cancel();
        stop();
        view = 0;
        super.onDetachedFromWindow();
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {   // and not the focus, see PadView
        super.onWindowVisibilityChanged(visibility);
        if (visibility == VISIBLE) return;
        input.cancel();
        cancelFingers();
    }
}
