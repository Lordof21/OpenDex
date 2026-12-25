// The programs that start with Windows, for this user: one named entry each (OpenDeX itself, start.rs; its remote control process,
// remote.rs).

use windows::core::{w, PCWSTR};
use windows::Win32::System::Registry::{
    RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_RT_REG_BINARY, RRF_RT_REG_SZ,
};

const RUN: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Run");
/// Where the Task Manager and Settings keep "off" for an entry that stays in RUN.
const APPROVED: PCWSTR = w!(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run");
const LONGEST: usize = 1024;

pub struct Entry(pub PCWSTR);

impl Entry {
    pub fn command(&self) -> Option<String> {
        let mut text = [0u16; LONGEST];
        let mut size = std::mem::size_of_val(&text) as u32;
        let read = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, RUN, self.0, RRF_RT_REG_SZ, None, Some(text.as_mut_ptr().cast()), Some(&mut size))
        };
        read.is_ok().then(|| String::from_utf16_lossy(&text).trim_end_matches('\0').to_string())
    }

    /// It is there, and the user has not switched it off in Windows.
    pub fn is_on(&self) -> bool {
        let mut state = [0u8; 12];
        let mut size = state.len() as u32;
        let read = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, APPROVED, self.0, RRF_RT_REG_BINARY, None, Some(state.as_mut_ptr().cast()), Some(&mut size))
        };
        let switched_off = read.is_ok() && state[0] & 1 == 1;
        self.command().is_some() && !switched_off
    }

    /// "On" here means on, whatever Windows had noted about it.
    pub fn write(&self, command: &str) {
        self.set(command);
        let _ = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, APPROVED, self.0) };
    }

    /// The program was moved to another folder: the entry follows, and stays off if it was.
    pub fn follow(&self, command: &str) {
        if self.command().is_some_and(|entry| entry != command) {
            self.set(command);
        }
    }

    fn set(&self, command: &str) {
        let wide: Vec<u16> = command.encode_utf16().chain([0]).collect();
        let written = unsafe {
            RegSetKeyValueW(HKEY_CURRENT_USER, RUN, self.0, REG_SZ.0, Some(wide.as_ptr().cast()), (wide.len() * 2) as u32)
        };
        if written.is_err() {
            log::warn!("[startup] could not be entered into the startup programs: {written:?}");
        }
    }

    pub fn remove(&self) {
        let _ = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, RUN, self.0) }; // not there: that is what was asked for
    }
}
