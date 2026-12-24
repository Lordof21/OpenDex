// Lock and sleep on macOS. The lock is only announced as a distributed notification (undocumented, unchanged since 10.7).

use std::ptr::NonNull;
use std::sync::Once;

use block2::RcBlock;
use objc2_app_kit::{NSWorkspace, NSWorkspaceDidWakeNotification, NSWorkspaceWillSleepNotification};
use objc2_foundation::{NSDistributedNotificationCenter, NSNotification, NSNotificationCenter, NSNotificationName, NSString};
use tauri::AppHandle;

use super::{change, Change};

static WATCHING: Once = Once::new();

fn on(centre: &NSNotificationCenter, name: &NSNotificationName, app: &AppHandle, what: Change) {
    let app = app.clone();
    let tell = RcBlock::new(move |_: NonNull<NSNotification>| change(&app, what));
    let observer = unsafe { centre.addObserverForName_object_queue_usingBlock(Some(name), None, None, &tell) };
    std::mem::forget(observer); // for the life of the process
}

/// On the main thread; the main window may come and go (standby), the watch stays.
pub fn watch(app: &AppHandle) {
    WATCHING.call_once(|| {
        let session = NSDistributedNotificationCenter::defaultCenter();
        on(&session, &NSString::from_str("com.apple.screenIsLocked"), app, Change::Locked(true));
        on(&session, &NSString::from_str("com.apple.screenIsUnlocked"), app, Change::Locked(false));
        let machine = NSWorkspace::sharedWorkspace().notificationCenter();
        unsafe {
            on(&machine, NSWorkspaceWillSleepNotification, app, Change::Asleep(true));
            on(&machine, NSWorkspaceDidWakeNotification, app, Change::Asleep(false));
        }
    });
}
