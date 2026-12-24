// The resize ghost on Linux: one GTK popup, transparent and click-through, with a dashed outline and the size in the middle. It
// needs a compositor and a window that can be placed: without either (native Wayland, an old X11 desktop) no ghost is shown.

use std::cell::RefCell;
use std::rc::Rc;

use gtk::cairo;
use gtk::prelude::*;
use tauri::AppHandle;

use super::Ghost;

struct Panel {
    window: gtk::Window,
    drawn: Rc<RefCell<Option<Ghost>>>,
}

thread_local! {
    static PANEL: RefCell<Option<Panel>> = const { RefCell::new(None) };
}

fn make() -> Option<Panel> {
    let display = gtk::gdk::Display::default()?;
    let screen = display.default_screen();
    let visual = screen.rgba_visual().filter(|_| screen.is_composited())?;
    if !display.backend().is_x11() {
        return None;
    }
    let window = gtk::Window::new(gtk::WindowType::Popup);
    window.set_visual(Some(&visual));
    window.set_app_paintable(true);
    window.set_accept_focus(false);
    window.set_keep_above(true);
    let drawn: Rc<RefCell<Option<Ghost>>> = Rc::default();
    let state = drawn.clone();
    window.connect_draw(move |_, cr| {
        if let Some(ghost) = &*state.borrow() {
            let _ = draw(cr, ghost);
        }
        gtk::glib::Propagation::Stop
    });
    // An empty input shape: the pointer reaches what is underneath.
    window.connect_realize(|w| w.input_shape_combine_region(Some(&cairo::Region::create())));
    Some(Panel { window, drawn })
}

fn draw(cr: &cairo::Context, ghost: &Ghost) -> Result<(), cairo::Error> {
    cr.set_operator(cairo::Operator::Source);
    cr.set_source_rgba(0.0, 0.0, 0.0, 0.0);
    cr.paint()?;
    cr.set_operator(cairo::Operator::Over);
    let [r, g, b] = ghost.accent.map(|c| f64::from(c) / 255.0);
    let (w, h) = (ghost.w - 2.0, ghost.h - 2.0);
    let radius = 10.0_f64.min(w / 2.0).min(h / 2.0).max(0.0);
    let quarter = std::f64::consts::FRAC_PI_2;
    cr.new_sub_path();
    for (i, (x, y)) in [(w - radius, radius), (w - radius, h - radius), (radius, h - radius), (radius, radius)].into_iter().enumerate() {
        cr.arc(x + 1.0, y + 1.0, radius, quarter * (i as f64 - 1.0), quarter * i as f64);
    }
    cr.close_path();
    cr.set_source_rgba(r, g, b, if ghost.waiting { 0.16 } else { 0.08 });
    cr.fill_preserve()?;
    cr.set_source_rgb(r, g, b);
    cr.set_line_width(2.0);
    cr.set_dash(&[7.0, 5.0], 0.0);
    cr.stroke()?;

    cr.select_font_face("monospace", cairo::FontSlant::Normal, cairo::FontWeight::Bold);
    cr.set_font_size(13.0);
    let text = cr.text_extents(&ghost.text)?;
    let (x, y) = ((ghost.w - text.width()) / 2.0, (ghost.h + text.height()) / 2.0);
    cr.set_source_rgba(0.0, 0.0, 0.0, 0.65);
    cr.rectangle(x - 12.0, y - text.height() - 7.0, text.width() + 24.0, text.height() + 14.0);
    cr.fill()?;
    cr.set_source_rgb(1.0, 1.0, 1.0);
    cr.move_to(x, y);
    cr.show_text(&ghost.text)
}

pub fn show(app: &AppHandle, ghost: Ghost) {
    let _ = app.run_on_main_thread(move || {
        PANEL.with(|panel| {
            let mut panel = panel.borrow_mut();
            if panel.is_none() {
                *panel = make();
            }
            let Some(Panel { window, drawn }) = &*panel else { return };
            window.move_(ghost.x.round() as i32, ghost.y.round() as i32);
            window.resize(ghost.w.round().max(2.0) as i32, ghost.h.round().max(2.0) as i32);
            *drawn.borrow_mut() = Some(ghost);
            window.show();
            window.queue_draw();
        });
    });
}

pub fn hide(app: &AppHandle) {
    let _ = app.run_on_main_thread(|| {
        PANEL.with(|panel| {
            if let Some(panel) = &*panel.borrow() {
                panel.window.hide();
            }
        });
    });
}
