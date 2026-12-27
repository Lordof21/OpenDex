package com.opendex.phone.system;

import androidx.annotation.NonNull;
import com.facebook.react.uimanager.SimpleViewManager;
import com.facebook.react.uimanager.ThemedReactContext;
import com.facebook.react.uimanager.ViewManagerDelegate;
import com.facebook.react.viewmanagers.OpenDexEdgeManagerDelegate;
import com.facebook.react.viewmanagers.OpenDexEdgeManagerInterface;

/** src/native/EdgeNativeComponent.ts. */
public final class EdgeViewManager extends SimpleViewManager<EdgeView> implements OpenDexEdgeManagerInterface<EdgeView> {
    private final ViewManagerDelegate<EdgeView> delegate = new OpenDexEdgeManagerDelegate<>(this);

    @NonNull
    @Override
    public String getName() {
        return "OpenDexEdge";
    }

    @Override
    protected ViewManagerDelegate<EdgeView> getDelegate() {
        return delegate;
    }

    @NonNull
    @Override
    protected EdgeView createViewInstance(@NonNull ThemedReactContext context) {
        return new EdgeView(context);
    }
}
