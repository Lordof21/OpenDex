package com.opendex.phone.screen;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.ViewManagerDelegate;
import com.facebook.react.viewmanagers.OpenDexScreenManagerDelegate;
import com.facebook.react.viewmanagers.OpenDexScreenManagerInterface;
import com.opendex.phone.link.LinkCore;
import com.opendex.phone.pad.PadInput;
import com.opendex.phone.pad.PadManager;

/** Properties and events of src/native/ScreenViewNativeComponent.ts. */
public final class ScreenViewManager extends PadManager<ScreenView>
        implements OpenDexScreenManagerInterface<ScreenView> {
    private final ViewManagerDelegate<ScreenView> delegate = new OpenDexScreenManagerDelegate<>(this);
    private final LinkCore link;

    public ScreenViewManager(LinkCore link) {
        this.link = link;
    }

    @NonNull
    @Override
    public String getName() {
        return "OpenDexScreen";
    }

    @Override
    protected ViewManagerDelegate<ScreenView> getDelegate() {
        return delegate;
    }

    @NonNull
    @Override
    protected ScreenView createViewInstance(@NonNull ThemedReactContext context) {
        return new ScreenView(context, link);
    }

    @Override
    protected PadInput input(ScreenView view) {
        return view.input;
    }

    @Override
    public void setEnabled(ScreenView view, boolean value) {
        super.setEnabled(view, value);
        view.setUsable(value);
    }

    @Override
    public void setView(ScreenView view, int value) {
        view.setView(value);
    }

    @Override
    public void setInput(ScreenView view, @Nullable String value) {
        view.setTouch("touch".equals(value));
    }

    @Override
    public void setGlass(ScreenView view, int value) {
        view.setGlass(value);
    }

    @Override
    public void setFollow(ScreenView view, boolean value) {
        view.setFollow(value);
    }
}
