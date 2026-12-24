// The resize ghost on macOS: one borderless, click-through panel with a dashed outline and the size in the middle.

use std::cell::RefCell;

use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSBackingStoreType, NSColor, NSFloatingWindowLevel, NSFont, NSScreen, NSTextAlignment, NSTextField, NSView, NSWindow,
    NSWindowCollectionBehavior, NSWindowStyleMask,
};
use objc2_core_graphics::CGPath;
use objc2_foundation::{NSArray, NSNumber, NSPoint, NSRect, NSSize, NSString};
use objc2_quartz_core::CAShapeLayer;
use tauri::AppHandle;

use super::Ghost;

const LABEL_H: f64 = 26.0;

struct Panel {
    window: Retained<NSWindow>,
    outline: Retained<CAShapeLayer>,
    label: Retained<NSTextField>,
}

thread_local! {
    static PANEL: RefCell<Option<Panel>> = const { RefCell::new(None) };
}

fn make(mtm: MainThreadMarker) -> Panel {
    let empty = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(10.0, 10.0));
    let window = unsafe {
        NSWindow::initWithContentRect_styleMask_backing_defer(
            NSWindow::alloc(mtm),
            empty,
            NSWindowStyleMask::Borderless,
            NSBackingStoreType::Buffered,
            false,
        )
    };
    unsafe { window.setReleasedWhenClosed(false) };
    window.setOpaque(false);
    window.setBackgroundColor(Some(&NSColor::clearColor()));
    window.setHasShadow(false);
    window.setIgnoresMouseEvents(true);
    window.setLevel(NSFloatingWindowLevel + 1);
    window.setCollectionBehavior(NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::FullScreenAuxiliary);
    let view = NSView::new(mtm);
    view.setWantsLayer(true);
    let outline = CAShapeLayer::new();
    outline.setLineWidth(2.0);
    outline.setLineDashPattern(Some(&NSArray::from_retained_slice(&[NSNumber::new_f64(7.0), NSNumber::new_f64(5.0)])));
    if let Some(layer) = view.layer() {
        layer.addSublayer(&outline);
    }
    let label = NSTextField::labelWithString(&NSString::new(), mtm);
    label.setAlignment(NSTextAlignment::Center);
    label.setFont(Some(&NSFont::monospacedDigitSystemFontOfSize_weight(13.0, 0.3)));
    label.setTextColor(Some(&NSColor::whiteColor()));
    label.setDrawsBackground(true);
    label.setBackgroundColor(Some(&NSColor::colorWithSRGBRed_green_blue_alpha(0.0, 0.0, 0.0, 0.65)));
    view.addSubview(&label);
    window.setContentView(Some(&view));
    Panel { window, outline, label }
}

pub fn show(app: &AppHandle, ghost: Ghost) {
    let _ = app.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else { return };
        PANEL.with(|panel| {
            let mut panel = panel.borrow_mut();
            let Panel { window, outline, label } = panel.get_or_insert_with(|| make(mtm));
            // The page counts from the top of the first screen, Cocoa from its bottom.
            let top = NSScreen::screens(mtm).firstObject().map_or(0.0, |s| s.frame().size.height);
            let frame = NSRect::new(NSPoint::new(ghost.x, top - ghost.y - ghost.h), NSSize::new(ghost.w, ghost.h));
            window.setFrame_display(frame, true);
            let [r, g, b] = ghost.accent.map(|c| f64::from(c) / 255.0);
            let line = NSColor::colorWithSRGBRed_green_blue_alpha(r, g, b, 1.0);
            let fill = NSColor::colorWithSRGBRed_green_blue_alpha(r, g, b, if ghost.waiting { 0.16 } else { 0.08 });
            let inside = NSRect::new(NSPoint::new(1.0, 1.0), NSSize::new((ghost.w - 2.0).max(1.0), (ghost.h - 2.0).max(1.0)));
            let radius = 10.0_f64.min(inside.size.width / 2.0).min(inside.size.height / 2.0);
            let path = unsafe { CGPath::with_rounded_rect(inside, radius, radius, std::ptr::null()) };
            outline.setPath(Some(&path));
            outline.setStrokeColor(Some(&line.CGColor()));
            outline.setFillColor(Some(&fill.CGColor()));
            label.setStringValue(&NSString::from_str(&ghost.text));
            let width = (ghost.text.chars().count() as f64 * 9.0 + 24.0).min(ghost.w);
            label.setFrame(NSRect::new(NSPoint::new((ghost.w - width) / 2.0, (ghost.h - LABEL_H) / 2.0), NSSize::new(width, LABEL_H)));
            window.orderFrontRegardless(); // in front, never the active window
        });
    });
}

pub fn hide(app: &AppHandle) {
    let _ = app.run_on_main_thread(|| {
        PANEL.with(|panel| {
            if let Some(panel) = &*panel.borrow() {
                panel.window.orderOut(None::<&AnyObject>);
            }
        });
    });
}
