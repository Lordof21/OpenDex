// While OpenDeX waits in the tray (standby.rs), the last phone may turn up. Nothing is asked for at intervals: Windows says when a USB
// device comes or goes, when a phone with wireless debugging announces itself on the network, when this computer's addresses change and
// when it wakes. After the last two, one look is taken. The remote control process says when the phone's app has come to this PC. A phone that is reached over port 5555 only announces nothing: for it that one
// look at its last address is all there is, and the settings say so.
//
// macOS and Linux have only the last of these signs: the remote control process says over the shell's own socket (shell_link.rs) that the
// phone's app has come, and leaves the same in a file for a shell that starts later (backend/opendex_remote/posix.py).

use std::time::{Duration, Instant};

use serde::Serialize;

/// Gone for less than this, and the phone never left: it changes its USB functions, or its adbd restarts.
const BLINK: Duration = Duration::from_secs(3);

/// ~/.opendex/last-phone.json (backend/app/device/last_phone.py).
#[derive(serde::Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Phone {
    pub serial: String,
    pub name: String,
    pub ip: String,
    pub port: u16,
    /// "tls": it announces itself; "plain": its last address may be tried; "none".
    pub wireless: String,
    pub android_id: String,
    /// Whether its app coming to this PC counts, too.
    pub app: bool,
}

/// For the panel: which phone OpenDeX waits for, and whether it is there.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Shown {
    pub name: String,
    pub usb: bool,
    pub wifi: bool,
}

/// One way to the phone: is it there, and did it just come?
#[derive(Debug, Default)]
struct Way {
    here: bool,
    gone: Option<Instant>,
}

impl Way {
    /// True: it was away and is here now.
    fn came(&mut self, now: Instant) -> bool {
        let blinked = self.gone.take().is_some_and(|at| now.duration_since(at) < BLINK);
        let came = !self.here && !blinked;
        self.here = true;
        came
    }

    fn left(&mut self, now: Instant) {
        if self.here {
            self.here = false;
            self.gone = Some(now);
        }
    }

    /// What holds, without anybody having come.
    fn note(&mut self, here: bool) {
        *self = Way { here, gone: None };
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
/// `\\?\USB#VID_18D1&PID_4EE7#<serial>#{…}`: the device itself, whose parts have other names.
fn is_usb_path_of(path: &str, serial: &str) -> bool {
    !serial.is_empty() && path.split('#').nth(2).is_some_and(|part| part.eq_ignore_ascii_case(serial))
}

#[cfg_attr(not(windows), allow(dead_code))]
/// `adb-<serial>-<random>._adb-tls-connect._tcp.local`
fn is_advert_of(name: &str, serial: &str) -> bool {
    let start = format!("adb-{serial}-");
    !serial.is_empty() && name.get(..start.len()).is_some_and(|part| part.eq_ignore_ascii_case(&start))
}

pub fn last_phone(app: &tauri::AppHandle) -> Option<Phone> {
    use tauri::Manager;
    let path = app.path().home_dir().ok()?.join(".opendex").join("last-phone.json");
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

#[cfg(windows)]
pub use win::{begin, end, shown};

#[cfg(not(windows))]
pub use posix::{begin, end, hear, shown};

/// ~/.opendex/run/phones.json: whose app is here, by ANDROID_ID.
#[cfg(any(not(windows), test))]
fn is_noted(phones: &[u8], android_id: &str) -> bool {
    serde_json::from_slice::<serde_json::Value>(phones).is_ok_and(|phones| phones[android_id].as_bool() == Some(true))
}

#[cfg(not(windows))]
mod posix {
    use std::sync::Mutex;
    use std::time::Instant;

    use tauri::{AppHandle, Emitter, Manager};

    use super::{is_noted, last_phone, Phone, Shown, Way};

    const CHANGED: &str = "opendex://standby-phone";

    struct Watch {
        app: AppHandle,
        phone: Phone,
        by_app: Way,
    }

    static WATCH: Mutex<Option<Watch>> = Mutex::new(None);

    impl Watch {
        fn shown(&self) -> Shown {
            Shown { name: self.phone.name.clone(), usb: false, wifi: self.by_app.here }
        }
    }

    pub fn shown() -> Option<Shown> {
        WATCH.lock().unwrap().as_ref().map(Watch::shown)
    }

    /// `by_user`: OpenDeX was closed while the phone may well be there. Then only one that comes anew counts.
    pub fn begin(app: &AppHandle, by_user: bool) {
        if !crate::start::load(app).watch {
            return;
        }
        let Some(phone) = last_phone(app).filter(|phone| phone.app && !phone.android_id.is_empty()) else { return };
        let file = app.path().home_dir().ok().map(|home| home.join(".opendex").join("run").join("phones.json"));
        let is_here = file.and_then(|file| std::fs::read(file).ok()).is_some_and(|phones| is_noted(&phones, &phone.android_id));
        let mut watch = Watch { app: app.clone(), phone, by_app: Way::default() };
        if by_user {
            watch.by_app.note(is_here);
        }
        let android_id = watch.phone.android_id.clone();
        *WATCH.lock().unwrap() = Some(watch);
        if is_here && !by_user {
            hear(&android_id, true);
        }
    }

    pub fn end() {
        *WATCH.lock().unwrap() = None;
    }

    /// The phone's app is connected to the remote control process, or has gone.
    pub fn hear(android_id: &str, here: bool) {
        let mut waiting = WATCH.lock().unwrap();
        let Some(watch) = waiting.as_mut().filter(|watch| watch.phone.android_id == android_id) else { return };
        let arrived = here && watch.by_app.came(Instant::now());
        if !here {
            watch.by_app.left(Instant::now());
        }
        let (app, now) = (watch.app.clone(), watch.shown());
        if arrived {
            *waiting = None;
        }
        drop(waiting); // waking up ends the watch, too
        if arrived {
            log::info!("[arrival] the last phone is here");
            crate::standby::wake_for_phone(&app);
        } else {
            let _ = app.emit_to(crate::standby::PANEL, CHANGED, now);
        }
    }
}

#[cfg(windows)]
mod win {
    use std::ffi::c_void;
    use std::net::{SocketAddr, TcpStream};
    use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};

    use tauri::{AppHandle, Emitter};
    use windows::core::{w, GUID, HSTRING, PCWSTR};
    use windows::Win32::Devices::DeviceAndDriverInstallation::{
        CM_Get_Device_Interface_ListW, CM_Get_Device_Interface_List_SizeW, CM_Register_Notification,
        CM_GET_DEVICE_INTERFACE_LIST_PRESENT, CM_NOTIFY_ACTION, CM_NOTIFY_ACTION_DEVICEINTERFACEARRIVAL,
        CM_NOTIFY_ACTION_DEVICEINTERFACEREMOVAL, CM_NOTIFY_EVENT_DATA, CM_NOTIFY_FILTER, CM_NOTIFY_FILTER_TYPE_DEVICEINTERFACE,
        CR_SUCCESS, HCMNOTIFICATION,
    };
    use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
    use windows::Win32::NetworkManagement::Dns::{
        DnsFree, DnsFreeRecordList, DnsServiceBrowse, DnsServiceBrowseCancel, DNS_QUERY_REQUEST_VERSION1, DNS_RECORDW,
        DNS_SERVICE_BROWSE_REQUEST, DNS_SERVICE_BROWSE_REQUEST_0, DNS_SERVICE_CANCEL, DNS_TYPE_PTR,
    };
    use windows::Win32::NetworkManagement::IpHelper::{NotifyUnicastIpAddressChange, MIB_NOTIFICATION_TYPE, MIB_UNICASTIPADDRESS_ROW};
    use windows::Win32::Networking::WinSock::AF_INET;
    use windows::Win32::System::Power::{PowerRegisterSuspendResumeNotification, DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS};
    use windows::Win32::System::Threading::{CreateEventW, SetEvent, WaitForMultipleObjects, INFINITE};
    use windows::Win32::UI::WindowsAndMessaging::{DEVICE_NOTIFY_CALLBACK, PBT_APMRESUMEAUTOMATIC};

    use super::{is_advert_of, is_usb_path_of, last_phone, Phone, Shown, Way};

    /// GUID_DEVINTERFACE_USB_DEVICE
    const USB_DEVICE: GUID = GUID::from_u128(0xA5DCBF10_6530_11D2_901F_00C04FB951ED);
    const SERVICE: PCWSTR = w!("_adb-tls-connect._tcp.local");
    /// After the user closed OpenDeX the phone comes and goes for a moment: its port is closed, its adbd restarts.
    const SETTLE: Duration = Duration::from_secs(8);
    /// An address change comes as several, and the network is not up at the first.
    const CALM: Duration = Duration::from_secs(4);
    /// How long an announcement may take after the question.
    const ANSWER: Duration = Duration::from_secs(5);
    const REACH: Duration = Duration::from_secs(2);
    pub const CHANGED: &str = "opendex://standby-phone";

    enum News {
        Begin { app: AppHandle, by_user: bool },
        End,
        Usb { path: String, here: bool },
        Advert { name: String, here: bool },
        /// The phone's app is connected to the remote control process.
        App { android_id: String, here: bool },
        /// The network is another one, or the computer woke.
        Moved,
    }

    static NEWS: OnceLock<Sender<News>> = OnceLock::new();
    static SHOWN: Mutex<Option<Shown>> = Mutex::new(None);

    pub fn shown() -> Option<Shown> {
        SHOWN.lock().unwrap().clone()
    }

    /// `by_user`: OpenDeX was closed while the phone may well be there. Then only one that comes anew counts.
    pub fn begin(app: &AppHandle, by_user: bool) {
        let news = NEWS.get_or_init(|| {
            let (tell, hear) = channel();
            std::thread::spawn(move || listen(hear));
            tell
        });
        let _ = news.send(News::Begin { app: app.clone(), by_user });
    }

    pub fn end() {
        tell(News::End);
    }

    fn tell(news: News) {
        if let Some(sender) = NEWS.get() {
            let _ = sender.send(news);
        }
    }

    /// What is looked at once, some time from now.
    #[derive(Clone, Copy, PartialEq)]
    enum Due {
        /// The dust has settled: take what is there as given.
        Settled,
        Look,
        /// Nobody has announced himself since the question.
        Unanswered,
    }

    struct Watch {
        app: AppHandle,
        phone: Phone,
        usb: Way,
        wifi: Way,
        by_app: Way,
        _sign: Option<AppSign>,
        /// Until things have settled nothing is news.
        is_settling: bool,
        due: Option<(Instant, Due)>,
        answered: bool,
        browse: Option<Browse>,
    }

    /// The one thread that decides. It sleeps until Windows has something to say.
    fn listen(news: Receiver<News>) {
        subscribe();
        let mut watch: Option<Watch> = None;
        loop {
            let next = match watch.as_ref().and_then(|w| w.due) {
                Some((at, _)) => news.recv_timeout(at.saturating_duration_since(Instant::now())),
                None => news.recv().map_err(|_| RecvTimeoutError::Disconnected),
            };
            let arrived = match (next, &mut watch) {
                (Ok(News::Begin { app, by_user }), _) => {
                    watch = Watch::new(app, by_user);
                    watch.as_mut().is_some_and(|w| !by_user && w.first_look())
                }
                (Ok(News::End), _) => {
                    watch = None;
                    *SHOWN.lock().unwrap() = None;
                    false
                }
                (Ok(event), Some(watch)) => watch.hear(event),
                (Err(RecvTimeoutError::Timeout), Some(watch)) => watch.on_due(),
                (Err(RecvTimeoutError::Disconnected), _) => return,
                (_, None) => false,
            };
            let Some(w) = &watch else { continue };
            w.publish();
            if arrived {
                log::info!("[arrival] the last phone is here");
                let app = w.app.clone();
                watch = None;
                *SHOWN.lock().unwrap() = None;
                crate::standby::wake_for_phone(&app);
            }
        }
    }

    impl Watch {
        fn new(app: AppHandle, by_user: bool) -> Option<Self> {
            if !crate::start::load(&app).watch {
                return None;
            }
            let phone = last_phone(&app)?;
            let sign = (phone.app && !phone.android_id.is_empty()).then(|| AppSign::follow(&phone.android_id)).flatten();
            let mut watch = Watch {
                app, phone, usb: Way::default(), wifi: Way::default(), by_app: Way::default(), _sign: sign, is_settling: by_user, due: None, answered: false, browse: None,
            };
            if by_user {
                watch.usb.note(watch.is_plugged_in());
                watch.due = Some((Instant::now() + SETTLE, Due::Settled));
            }
            Some(watch)
        }

        fn first_look(&mut self) -> bool {
            let now = Instant::now();
            (self.is_plugged_in() && self.usb.came(now)) || self.look()
        }

        fn is_plugged_in(&self) -> bool {
            usb_devices().iter().any(|path| is_usb_path_of(path, &self.phone.serial))
        }

        fn hear(&mut self, news: News) -> bool {
            let now = Instant::now();
            let (way, here) = match &news {
                News::Usb { path, here } if is_usb_path_of(path, &self.phone.serial) => (&mut self.usb, *here),
                News::Advert { name, here } if is_advert_of(name, &self.phone.serial) => {
                    self.answered |= here;
                    (&mut self.wifi, *here)
                }
                News::App { android_id, here } if *android_id == self.phone.android_id => (&mut self.by_app, *here),
                News::Moved if !self.is_settling => {
                    self.due = Some((now + CALM, Due::Look));
                    return false;
                }
                _ => return false,
            };
            if self.is_settling {
                way.note(here);
                return false;
            }
            if !here {
                way.left(now);
                return false;
            }
            way.came(now)
        }

        fn on_due(&mut self) -> bool {
            match self.due.take() {
                Some((_, Due::Settled)) => {
                    self.usb.note(self.is_plugged_in());
                    let here = self.look();       // is_settling: an answer that comes later is noted, too
                    self.wifi.note(here || self.wifi.here);
                    if self.due.is_none() {
                        self.is_settling = false;
                    }
                    false
                }
                Some((_, Due::Look)) => self.look(),
                Some((_, Due::Unanswered)) => {
                    if self.is_settling {
                        self.is_settling = false;
                        self.wifi.note(self.answered);
                    } else if !self.answered {
                        self.wifi.left(Instant::now());
                    }
                    false
                }
                None => false,
            }
        }

        /// One look at the network. True: the phone answered at its last address, and had not been there.
        fn look(&mut self) -> bool {
            match self.phone.wireless.as_str() {
                "tls" => {
                    self.answered = false;
                    self.browse = None;           // the old one ends before the new one asks
                    self.browse = Browse::start();
                    self.due = Some((Instant::now() + ANSWER, Due::Unanswered));
                    false
                }
                "plain" => {
                    if answers(&self.phone) {
                        return self.wifi.came(Instant::now());
                    }
                    self.wifi.left(Instant::now());
                    false
                }
                _ => false,
            }
        }

        fn publish(&self) {
            let now = Shown { name: self.phone.name.clone(), usb: self.usb.here, wifi: self.wifi.here || self.by_app.here };
            let mut shown = SHOWN.lock().unwrap();
            if shown.as_ref() != Some(&now) {
                *shown = Some(now.clone());
                let _ = self.app.emit_to(crate::standby::PANEL, CHANGED, now);
            }
        }
    }

    /// The two events of backend/opendex_remote/arrival.py, `here` and `away`: one of them is set once that process runs. Dropped,
    /// it waits no more.
    struct AppSign(HANDLE);

    impl AppSign {
        fn follow(android_id: &str) -> Option<Self> {
            let event = |kind: &str| unsafe {
                CreateEventW(None, true, false, &HSTRING::from(format!("Local\\OpenDeX.{kind}.{android_id}")))
            };
            let made = unsafe { CreateEventW(None, true, false, None) }.and_then(|stop| Ok((stop, event("here")?, event("away")?)));
            let (stop, here, away) = made.inspect_err(|err| log::warn!("[arrival] no news of the phone's app: {err}")).ok()?;
            let handles = [stop, here, away].map(|handle| handle.0 as isize);
            let android_id = android_id.to_string();
            std::thread::spawn(move || {
                let [stop, here, away] = handles.map(|handle| HANDLE(handle as *mut c_void));
                let mut is_here = false;
                loop {
                    let change = if is_here { away } else { here };
                    if unsafe { WaitForMultipleObjects(&[stop, change], false, INFINITE) }.0 != WAIT_OBJECT_0.0 + 1 {
                        break;
                    }
                    is_here = !is_here;
                    tell(News::App { android_id: android_id.clone(), here: is_here });
                }
                for handle in [stop, here, away] {
                    let _ = unsafe { CloseHandle(handle) };
                }
            });
            Some(AppSign(stop))
        }
    }

    impl Drop for AppSign {
        fn drop(&mut self) {
            let _ = unsafe { SetEvent(self.0) };       // the thread closes it afterwards
        }
    }

    fn answers(phone: &Phone) -> bool {
        let Ok(ip) = phone.ip.parse() else { return false };
        TcpStream::connect_timeout(&SocketAddr::new(ip, phone.port), REACH).is_ok()
    }

    #[cfg(test)]
    mod live {
        /// By hand, with a phone on the cable: `cargo test -- --ignored --nocapture usb_devices`
        #[test]
        #[ignore]
        fn usb_devices_are_listed() {
            let serial = std::env::var("PHONE_SERIAL").expect("PHONE_SERIAL");
            assert!(super::usb_devices().iter().any(|path| super::is_usb_path_of(path, &serial)));
        }

        /// What backend/opendex_remote/arrival.py does, from the other side.
        #[test]
        fn the_phones_app_is_heard_of() {
            use super::*;
            let (tell, hear) = channel();
            NEWS.set(tell).ok().unwrap();
            let sign = AppSign::follow("test-phone").unwrap();
            let event = |kind: &str| unsafe {
                CreateEventW(None, true, false, &HSTRING::from(format!("Local\\OpenDeX.{kind}.test-phone"))).unwrap()
            };
            let (is_here, is_away) = (event("here"), event("away"));
            let next = || match hear.recv_timeout(Duration::from_secs(5)) {
                Ok(News::App { here, .. }) => here,
                _ => panic!("nothing was heard"),
            };
            unsafe { SetEvent(is_here).unwrap() };
            assert!(next());
            unsafe {
                windows::Win32::System::Threading::ResetEvent(is_here).unwrap();
                SetEvent(is_away).unwrap();
            }
            assert!(!next());
            drop(sign);
        }

        /// The question is accepted and can be taken back.
        #[test]
        fn windows_listens_for_announcements() {
            super::subscribe();
            assert!(super::Browse::start().is_some());
        }
    }

    // --- what Windows says. Asked for once and never taken back: while OpenDeX runs, nobody listens. ---

    fn subscribe() {
        unsafe {
            let mut filter = CM_NOTIFY_FILTER {
                cbSize: std::mem::size_of::<CM_NOTIFY_FILTER>() as u32,
                FilterType: CM_NOTIFY_FILTER_TYPE_DEVICEINTERFACE,
                ..Default::default()
            };
            filter.u.DeviceInterface.ClassGuid = USB_DEVICE;
            let mut usb = HCMNOTIFICATION::default();
            if CM_Register_Notification(&filter, None, Some(on_usb), &mut usb) != CR_SUCCESS {
                log::warn!("[arrival] no news about USB devices");
            }
            let mut addresses = HANDLE::default();
            if NotifyUnicastIpAddressChange(AF_INET, Some(on_address), None, false, &mut addresses).is_err() {
                log::warn!("[arrival] no news about the network");
            }
            // Kept by Windows for as long as it is registered, which is the life of the process.
            let wake = Box::leak(Box::new(DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS { Callback: Some(on_power), Context: std::ptr::null_mut() }));
            let mut power = std::ptr::null_mut();
            let recipient = HANDLE(std::ptr::from_mut(wake).cast());
            if PowerRegisterSuspendResumeNotification(DEVICE_NOTIFY_CALLBACK, recipient, &mut power).is_err() {
                log::warn!("[arrival] no news about waking up");
            }
        }
    }

    unsafe extern "system" fn on_usb(
        _: HCMNOTIFICATION, _: *const c_void, action: CM_NOTIFY_ACTION, data: *const CM_NOTIFY_EVENT_DATA, size: u32,
    ) -> u32 {
        let here = action == CM_NOTIFY_ACTION_DEVICEINTERFACEARRIVAL;
        if here || action == CM_NOTIFY_ACTION_DEVICEINTERFACEREMOVAL {
            // The link is as long as it needs to be and goes on behind the structure.
            let link = std::ptr::addr_of!((*data).u.DeviceInterface.SymbolicLink).cast::<u16>();
            let room = (size as usize).saturating_sub(link as usize - data as usize) / 2;
            let text = std::slice::from_raw_parts(link, room);
            let path = String::from_utf16_lossy(text.split(|c| *c == 0).next().unwrap_or_default());
            tell(News::Usb { path, here });
        }
        0
    }

    unsafe extern "system" fn on_address(_: *const c_void, _: *const MIB_UNICASTIPADDRESS_ROW, _: MIB_NOTIFICATION_TYPE) {
        tell(News::Moved);
    }

    unsafe extern "system" fn on_power(_: *const c_void, kind: u32, _: *const c_void) -> u32 {
        if kind == PBT_APMRESUMEAUTOMATIC {
            tell(News::Moved);
        }
        0
    }

    /// The USB devices that are plugged in now.
    fn usb_devices() -> Vec<String> {
        unsafe {
            let mut length = 0;
            let sized = CM_Get_Device_Interface_List_SizeW(&mut length, &USB_DEVICE, PCWSTR::null(), CM_GET_DEVICE_INTERFACE_LIST_PRESENT);
            let mut names = vec![0u16; length as usize];
            if sized != CR_SUCCESS
                || CM_Get_Device_Interface_ListW(&USB_DEVICE, PCWSTR::null(), &mut names, CM_GET_DEVICE_INTERFACE_LIST_PRESENT) != CR_SUCCESS
            {
                return Vec::new();
            }
            names.split(|c| *c == 0).filter(|name| !name.is_empty()).map(String::from_utf16_lossy).collect()
        }
    }

    /// Windows' own listener for announcements on the network. It ends when this is dropped.
    struct Browse(Box<DNS_SERVICE_CANCEL>);

    impl Browse {
        fn start() -> Option<Self> {
            const PENDING: i32 = 9506;
            let request = DNS_SERVICE_BROWSE_REQUEST {
                Version: DNS_QUERY_REQUEST_VERSION1.0 as u32,
                InterfaceIndex: 0,
                QueryName: SERVICE,
                Anonymous: DNS_SERVICE_BROWSE_REQUEST_0 { pBrowseCallback: Some(on_advert) },
                pQueryContext: std::ptr::null_mut(),
            };
            let mut cancel = Box::new(DNS_SERVICE_CANCEL::default());
            let started = unsafe { DnsServiceBrowse(&request, &mut *cancel) };
            if started != PENDING {
                log::warn!("[arrival] nobody listens for wireless phones: {started}");
                return None;
            }
            Some(Browse(cancel))
        }
    }

    impl Drop for Browse {
        fn drop(&mut self) {
            unsafe { DnsServiceBrowseCancel(&*self.0) };
        }
    }

    unsafe extern "system" fn on_advert(status: u32, _: *const c_void, records: *const DNS_RECORDW) {
        let mut next = records;
        while status == 0 && !next.is_null() {
            let record = &*next;
            if record.wType == DNS_TYPE_PTR.0 && !record.Data.PTR.pNameHost.is_null() {
                let name = record.Data.PTR.pNameHost.to_string().unwrap_or_default();
                tell(News::Advert { name, here: record.dwTtl > 0 });    // 0: it says goodbye
            }
            next = record.pNext;
        }
        if !records.is_null() {
            DnsFree(Some(records.cast()), DnsFreeRecordList);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_phone_itself_is_recognised() {
        let path = r"\\?\USB#VID_2717&PID_FF48#ABC123#{a5dcbf10-6530-11d2-901f-00c04fb951ed}";
        assert!(is_usb_path_of(path, "abc123"));
        assert!(!is_usb_path_of(path, "ABC12"));
        assert!(!is_usb_path_of(path, ""));
        assert!(is_advert_of("adb-ABC123-xYz9._adb-tls-connect._tcp.local", "abc123"));
        assert!(!is_advert_of("adb-ABC1234-xYz9._adb-tls-connect._tcp.local", "ABC123"));
        assert!(!is_advert_of("adb--x", ""));
    }

    #[test]
    fn the_note_says_whose_app_is_here() {
        let phones = br#"{"a1": true, "b2": false}"#;
        assert!(is_noted(phones, "a1"));
        assert!(!is_noted(phones, "b2") && !is_noted(phones, "c3") && !is_noted(b"", "a1"));
    }

    #[test]
    fn a_blink_is_not_an_arrival() {
        let start = Instant::now();
        let mut way = Way::default();
        assert!(way.came(start));
        assert!(!way.came(start), "said twice");
        way.left(start);
        assert!(!way.came(start + Duration::from_secs(1)), "its adbd restarted");
        way.left(start + Duration::from_secs(2));
        assert!(way.came(start + Duration::from_secs(9)));
    }

    #[test]
    fn a_phone_that_stayed_when_opendex_was_closed_has_to_leave_first() {
        let start = Instant::now();
        let mut way = Way::default();
        way.note(true);
        assert!(!way.came(start));
        way.left(start);
        assert!(way.came(start + Duration::from_secs(5)));
    }
}
