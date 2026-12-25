package com.opendex.phone.keys;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.facebook.react.uimanager.SimpleViewManager;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.ViewManagerDelegate;
import com.facebook.react.viewmanagers.OpenDexKeyInputManagerDelegate;
import com.facebook.react.viewmanagers.OpenDexKeyInputManagerInterface;
import com.opendex.phone.pad.PadInput;
import java.util.List;

/** Properties of src/native/KeyInputNativeComponent.ts. */
public final class KeyInputViewManager extends SimpleViewManager<KeyInputView>
        implements OpenDexKeyInputManagerInterface<KeyInputView> {
    private final ViewManagerDelegate<KeyInputView> delegate = new OpenDexKeyInputManagerDelegate<>(this);
    private final PadInput.Out out;

    public KeyInputViewManager(PadInput.Out out) {
        this.out = out;
    }

    @NonNull
    @Override
    public String getName() {
        return "OpenDexKeyInput";
    }

    @Override
    protected ViewManagerDelegate<KeyInputView> getDelegate() {
        return delegate;
    }

    @NonNull
    @Override
    protected KeyInputView createViewInstance(@NonNull ThemedReactContext context) {
        return new KeyInputView(context, out);
    }

    @Override
    public void setActive(KeyInputView view, boolean value) {
        view.setActive(value);
    }

    @Override
    public void setPassword(KeyInputView view, boolean value) {
        view.setPassword(value);
    }

    @Override
    public void setOnceMods(KeyInputView view, @Nullable String value) {
        view.setOnce(names(value));
    }

    @Override
    public void setLockedMods(KeyInputView view, @Nullable String value) {
        view.setLocked(names(value));
    }

    @Override
    public void setMoved(KeyInputView view, int value) {
        view.clear();
    }

    private static List<String> names(@Nullable String value) {
        return value == null || value.isEmpty() ? List.of() : List.of(value.split(","));
    }
}
