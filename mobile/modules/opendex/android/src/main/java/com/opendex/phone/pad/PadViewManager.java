package com.opendex.phone.pad;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.ViewManagerDelegate;
import com.facebook.react.viewmanagers.OpenDexPadManagerDelegate;
import com.facebook.react.viewmanagers.OpenDexPadManagerInterface;

/** Properties and events of src/native/PadViewNativeComponent.ts. */
public final class PadViewManager extends PadManager<PadView> implements OpenDexPadManagerInterface<PadView> {
    private final ViewManagerDelegate<PadView> delegate = new OpenDexPadManagerDelegate<>(this);
    private final PadInput.Out out;

    public PadViewManager(PadInput.Out out) {
        this.out = out;
    }

    @NonNull
    @Override
    public String getName() {
        return "OpenDexPad";
    }

    @Override
    protected ViewManagerDelegate<PadView> getDelegate() {
        return delegate;
    }

    @NonNull
    @Override
    protected PadView createViewInstance(@NonNull ThemedReactContext context) {
        return new PadView(context, out);
    }

    @Override
    protected PadInput input(PadView view) {
        return view.input;
    }

    @Override
    protected void onAfterUpdateTransaction(@NonNull PadView view) {
        super.onAfterUpdateTransaction(view);
        view.claimBorders();
    }

    @Override
    public void setButtons(PadView view, @Nullable String value) {
        view.input.settings.buttons = value == null ? "" : value;
    }

    @Override
    public void setPractice(PadView view, boolean value) {
        view.input.settings.practice = value;
    }

    @Override
    public void setTyping(PadView view, boolean value) {
        view.input.settings.typing = value;
    }

    @Override
    public void setLens(PadView view, boolean value) {
        view.input.settings.lens = value;
    }
}
