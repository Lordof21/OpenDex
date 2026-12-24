use objc2::rc::autoreleasepool;
use objc2::runtime::AnyObject;
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSPasteboard, NSPasteboardTypePNG, NSPasteboardTypeString, NSPasteboardTypeTIFF,
};
use objc2_foundation::{NSData, NSDictionary, NSString};
use tauri::AppHandle;

use super::{Content, Kind};

/// The marks password managers and clipboard tools agreed on (nspasteboard.org).
const PRIVATE: [&str; 3] = ["org.nspasteboard.ConcealedType", "org.nspasteboard.TransientType", "com.agilebits.onepassword"];

pub fn init() {}

pub fn sequence() -> i64 {
    autoreleasepool(|_| NSPasteboard::generalPasteboard().changeCount() as i64)
}

/// The system may ask the user first ("wants to paste from…"); a refusal reads as an empty clipboard.
pub fn read(_app: &AppHandle) -> Result<Content, String> {
    autoreleasepool(|_| {
        let board = NSPasteboard::generalPasteboard();
        let private = board.types().is_some_and(|types| types.iter().any(|t| PRIVATE.contains(&t.to_string().as_str())));
        unsafe {
            if let Some(text) = board.stringForType(NSPasteboardTypeString) {
                let data = text.to_string().into_bytes();
                return Ok(if data.is_empty() { Content::none(private) } else { Content { kind: Kind::Text, data, private } });
            }
            if let Some(png) = board.dataForType(NSPasteboardTypePNG) {
                return Ok(Content { kind: Kind::Image, data: png.to_vec(), private });
            }
            // What most programs put there for a picture (a screenshot, Preview).
            if let Some(png) = board.dataForType(NSPasteboardTypeTIFF).and_then(|tiff| png_of(&tiff)) {
                return Ok(Content { kind: Kind::Image, data: png, private });
            }
        }
        Ok(Content::none(private))
    })
}

fn png_of(tiff: &NSData) -> Option<Vec<u8>> {
    let bitmap = NSBitmapImageRep::imageRepWithData(tiff)?;
    let none = NSDictionary::<NSString, AnyObject>::new();
    unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &none) }.map(|data| data.to_vec())
}

pub fn write_text(_app: &AppHandle, text: &str) -> Result<(), String> {
    autoreleasepool(|_| {
        let board = NSPasteboard::generalPasteboard();
        board.clearContents();
        let done = unsafe { board.setString_forType(&NSString::from_str(text), NSPasteboardTypeString) };
        done.then_some(()).ok_or_else(|| "the clipboard did not take the text".to_string())
    })
}

pub fn write_image(_app: &AppHandle, png: &[u8]) -> Result<(), String> {
    autoreleasepool(|_| {
        let board = NSPasteboard::generalPasteboard();
        board.clearContents();
        let done = unsafe { board.setData_forType(Some(&NSData::with_bytes(png)), NSPasteboardTypePNG) };
        done.then_some(()).ok_or_else(|| "the clipboard did not take the picture".to_string())
    })
}
