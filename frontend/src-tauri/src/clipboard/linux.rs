use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::time::Duration;

use gtk::gdk;
use gtk::gdk_pixbuf::{prelude::*, PixbufLoader};
use gtk::glib::object::ObjectExt;
use tauri::AppHandle;

use super::{Content, Kind};

/// KDE's convention, which KeePassXC and others follow: the content is a password when this target says "secret".
const PASSWORD_HINT: &str = "x-kde-passwordManagerHint";
const PATIENCE: Duration = Duration::from_secs(3);

static CHANGES: AtomicI64 = AtomicI64::new(1);

fn board() -> gtk::Clipboard {
    gtk::Clipboard::get(&gdk::SELECTION_CLIPBOARD)
}

pub fn init() {
    // The binding has no method for this signal of GtkClipboard.
    board().connect_local("owner-change", false, |_| {
        CHANGES.fetch_add(1, Ordering::SeqCst);
        None
    });
}

pub fn sequence() -> i64 {
    CHANGES.load(Ordering::SeqCst)
}

/// GTK's clipboard lives on the main thread; the answer comes back on a channel.
fn on_main<T: Send + 'static>(app: &AppHandle, work: impl FnOnce(Sender<Result<T, String>>) + Send + 'static) -> Result<T, String> {
    let (tx, rx) = channel();
    app.run_on_main_thread(move || work(tx)).map_err(|e| e.to_string())?;
    rx.recv_timeout(PATIENCE).map_err(|_| "the clipboard did not answer".to_string())?
}

/// The callbacks (never `wait_for_*`, which would run a second main loop inside ours): is it marked, then text, then a picture.
pub fn read(app: &AppHandle) -> Result<Content, String> {
    on_main(app, |tx| {
        board().request_contents(&gdk::Atom::intern(PASSWORD_HINT), move |board, hint| {
            let private = hint.data().starts_with(b"secret");
            board.request_text(move |board, text| {
                if let Some(text) = text.filter(|t| !t.is_empty()) {
                    let _ = tx.send(Ok(Content { kind: Kind::Text, data: text.as_bytes().to_vec(), private }));
                    return;
                }
                board.request_image(move |_, picture| {
                    let png = picture.and_then(|p| p.save_to_bufferv("png", &[]).ok());
                    let _ = tx.send(Ok(match png {
                        Some(data) => Content { kind: Kind::Image, data, private },
                        None => Content::none(private),
                    }));
                });
            });
        });
    })
}

pub fn write_text(app: &AppHandle, text: &str) -> Result<(), String> {
    let text = text.to_string();
    on_main(app, move |tx| {
        board().set_text(&text);
        let _ = tx.send(Ok(()));
    })
}

pub fn write_image(app: &AppHandle, png: &[u8]) -> Result<(), String> {
    let png = png.to_vec();
    on_main(app, move |tx| {
        let picture = (|| {
            let loader = PixbufLoader::with_type("png").map_err(|e| e.to_string())?;
            loader.write(&png).map_err(|e| e.to_string())?;
            loader.close().map_err(|e| e.to_string())?;
            loader.pixbuf().ok_or_else(|| "not a picture".to_string())
        })();
        let _ = tx.send(picture.map(|picture| board().set_image(&picture)));
    })
}
