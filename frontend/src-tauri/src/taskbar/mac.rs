// The Dock icon's menu (a right click): the recent phone apps and OpenDeX's three tasks. macOS asks the application's delegate for
// it each time; Tauri's delegate has no such method, so it is given one.

use std::cell::RefCell;
use std::ffi::c_char;
use std::sync::{Mutex, Once, OnceLock};

use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Imp, ProtocolObject, Sel};
use objc2::{define_class, msg_send, sel, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSApplication, NSApplicationDelegate, NSMenu, NSMenuItem};
use objc2_foundation::{NSObject, NSObjectProtocol, NSString};
use tauri::AppHandle;

use super::Entry;

static ENTRIES: Mutex<Vec<Entry>> = Mutex::new(Vec::new());
static APP: OnceLock<AppHandle> = OnceLock::new();
static INSTALLED: Once = Once::new();

define_class!(
    // SAFETY: NSObject has no subclassing requirements and the class adds no state.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "OpenDexDockTarget"]
    struct Target;

    unsafe impl NSObjectProtocol for Target {}

    impl Target {
        #[unsafe(method(opendexOpen:))]
        fn open(&self, sender: &NSMenuItem) {
            let entry = usize::try_from(sender.tag()).ok().and_then(|i| ENTRIES.lock().unwrap().get(i).cloned());
            if let (Some(entry), Some(app)) = (entry, APP.get()) {
                crate::launch::receive(app, &crate::launch::split(&entry.arguments));
            }
        }
    }
);

thread_local! {
    /// The menu items hold their target weakly, and the Dock uses the menu after the method below has returned.
    static KEPT: RefCell<Option<(Retained<Target>, Retained<NSMenu>)>> = const { RefCell::new(None) };
}

extern "C-unwind" fn dock_menu(_this: &AnyObject, _method: Sel, _app: &AnyObject) -> *mut NSMenu {
    let Some(mtm) = MainThreadMarker::new() else { return std::ptr::null_mut() };
    let target: Retained<Target> = unsafe { msg_send![Target::alloc(mtm), init] };
    let menu = NSMenu::new(mtm);
    let entries = ENTRIES.lock().unwrap().clone();
    for (i, entry) in entries.iter().enumerate() {
        if i > 0 && entry.package.is_none() && entries[i - 1].package.is_some() {
            menu.addItem(&NSMenuItem::separatorItem(mtm));
        }
        let item = unsafe {
            NSMenuItem::initWithTitle_action_keyEquivalent(
                NSMenuItem::alloc(mtm),
                &NSString::from_str(&entry.title),
                Some(sel!(opendexOpen:)),
                &NSString::new(),
            )
        };
        item.setTag(i as isize);
        unsafe { item.setTarget(Some(&target)) };
        menu.addItem(&item);
    }
    let raw = Retained::as_ptr(&menu) as *mut NSMenu;
    KEPT.with(|kept| *kept.borrow_mut() = Some((target, menu)));
    raw
}

fn install() {
    let Some(mtm) = MainThreadMarker::new() else { return };
    let Some(delegate): Option<Retained<ProtocolObject<dyn NSApplicationDelegate>>> = NSApplication::sharedApplication(mtm).delegate() else {
        return;
    };
    let object: &AnyObject = (*delegate).as_ref();
    let class = object.class() as *const AnyClass as *mut AnyClass;
    // SAFETY: the method's real signature is `NSMenu *(id, SEL, NSApplication *)`, which "@@:@" says. If the class has one already
    // (a later Tauri), nothing is replaced.
    unsafe {
        let imp: extern "C-unwind" fn(&'static AnyObject, Sel, &'static AnyObject) -> *mut NSMenu = std::mem::transmute(dock_menu as *const ());
        let imp: Imp = std::mem::transmute(imp);
        objc2::ffi::class_addMethod(class, sel!(applicationDockMenu:), imp, c"@@:@".as_ptr() as *const c_char);
    }
}

pub fn set_menu(app: &AppHandle, entries: Vec<Entry>) {
    *ENTRIES.lock().unwrap() = entries;
    let _ = APP.set(app.clone());
    let _ = app.run_on_main_thread(|| INSTALLED.call_once(install));
}
