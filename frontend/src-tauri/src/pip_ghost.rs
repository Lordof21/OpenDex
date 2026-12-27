// Native Win32 resize ghost for PiP windows: draws the dashed box + physical-pixel badge directly via a single
// WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOPMOST window — zero WebView2 instances (< 2 MB
// instead of 60–110 MB per hovered PiP), zero focus stealing, zero (-32000, -32000) parking workaround, and 0 ms open.

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "linux")]
use linux as system;
#[cfg(target_os = "macos")]
use mac as system;

/// The box to show, in the page's own (logical) pixels of the screen.
#[cfg(not(windows))]
pub struct Ghost {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub text: String,
    pub waiting: bool,
    pub accent: [u8; 3],
}

#[cfg(windows)]
mod win32 {
    use std::ffi::c_void;
    use std::sync::{mpsc, Mutex, OnceLock};

    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, CreateFontW, DeleteDC, DeleteObject, DrawTextW, GetDC, ReleaseDC,
        SelectObject, SetBkMode, SetTextColor, AC_SRC_ALPHA, AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        BLENDFUNCTION, CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DIB_RGB_COLORS, DT_CENTER,
        DT_SINGLELINE, DT_VCENTER, FF_MODERN, FIXED_PITCH, FW_SEMIBOLD, HBITMAP, HFONT, OUT_DEFAULT_PRECIS,
        TRANSPARENT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, PostMessageW, RegisterClassW, SetWindowPos,
        ShowWindow, TranslateMessage, UpdateLayeredWindow, HWND_TOPMOST, MSG, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SW_HIDE, SW_SHOWNOACTIVATE, ULW_ALPHA, WM_APP, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
    };

    const WM_GHOST_UPDATE: u32 = WM_APP + 1;
    const WM_GHOST_HIDE: u32 = WM_APP + 2;

    #[derive(Clone)]
    pub struct GhostSpec {
        pub x: i32,
        pub y: i32,
        pub w: i32,
        pub h: i32,
        pub dpr: f64,
        pub text: String,
        pub waiting: bool,
        pub accent: [u8; 3],
    }

    struct GhostChannel {
        hwnd: isize,
        pending: Mutex<Option<GhostSpec>>,
    }

    static GHOST: OnceLock<Option<GhostChannel>> = OnceLock::new();

    unsafe extern "system" fn wnd_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match msg {
            WM_GHOST_UPDATE => {
                if let Some(Some(ch)) = GHOST.get() {
                    let spec = ch.pending.lock().ok().and_then(|mut g| g.take());
                    if let Some(spec) = spec {
                        paint_and_show(hwnd, &spec);
                    }
                }
                LRESULT(0)
            }
            WM_GHOST_HIDE => {
                let _ = ShowWindow(hwnd, SW_HIDE);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    fn ensure_channel() -> Option<&'static GhostChannel> {
        GHOST
            .get_or_init(|| {
                let (tx, rx) = mpsc::channel::<Option<isize>>();
                std::thread::Builder::new()
                    .name("opendex-pip-ghost".into())
                    .spawn(move || unsafe {
                        let class_name = w!("OpenDeXPipGhost");
                        let wc = WNDCLASSW {
                            lpfnWndProc: Some(wnd_proc),
                            hInstance: HINSTANCE::default(),
                            lpszClassName: class_name,
                            ..Default::default()
                        };
                        RegisterClassW(&wc);
                        let ex_style = WS_EX_LAYERED
                            | WS_EX_TRANSPARENT
                            | WS_EX_TOPMOST
                            | WS_EX_NOACTIVATE
                            | WS_EX_TOOLWINDOW;
                        let hwnd = CreateWindowExW(
                            ex_style,
                            class_name,
                            PCWSTR::null(),
                            WS_POPUP,
                            0,
                            0,
                            1,
                            1,
                            None,
                            None,
                            None,
                            None,
                        );
                        match hwnd {
                            Ok(h) => {
                                let _ = tx.send(Some(h.0 as isize));
                                let mut msg = MSG::default();
                                while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                                    let _ = TranslateMessage(&msg);
                                    DispatchMessageW(&msg);
                                }
                            }
                            Err(err) => {
                                log::warn!("[pip_ghost] CreateWindowExW failed: {err}");
                                let _ = tx.send(None);
                            }
                        }
                    })
                    .ok()?;
                let raw = rx.recv().ok()??;
                Some(GhostChannel { hwnd: raw, pending: Mutex::new(None) })
            })
            .as_ref()
    }

    pub fn show(spec: GhostSpec) {
        let Some(ch) = ensure_channel() else {
            return;
        };
        if let Ok(mut slot) = ch.pending.lock() {
            *slot = Some(spec);
        }
        unsafe {
            let _ = PostMessageW(Some(HWND(ch.hwnd as *mut c_void)), WM_GHOST_UPDATE, WPARAM(0), LPARAM(0));
        }
    }

    pub fn hide() {
        let Some(Some(ch)) = GHOST.get() else {
            return;
        };
        if let Ok(mut slot) = ch.pending.lock() {
            *slot = None;
        }
        unsafe {
            let _ = PostMessageW(Some(HWND(ch.hwnd as *mut c_void)), WM_GHOST_HIDE, WPARAM(0), LPARAM(0));
        }
    }

    /// Writes a premultiplied BGRA pixel at `(x, y)` inside a top-down `w x h` buffer.
    #[inline]
    pub(super) fn put_px(buf: &mut [u8], w: usize, h: usize, x: usize, y: usize, rgb: [u8; 3], a: u8) {
        if x >= w || y >= h {
            return;
        }
        let idx = (y * w + x) * 4;
        let alpha = a as u16;
        buf[idx] = ((rgb[2] as u16 * alpha + 127) / 255) as u8;     // B
        buf[idx + 1] = ((rgb[1] as u16 * alpha + 127) / 255) as u8; // G
        buf[idx + 2] = ((rgb[0] as u16 * alpha + 127) / 255) as u8; // R
        buf[idx + 3] = a;                                           // A
    }

    pub(super) fn pill_bounds(w: usize, h: usize, dpr: f64, text_len: usize, waiting: bool) -> Option<(usize, usize, usize, usize)> {
        if text_len == 0 {
            return None;
        }
        let margin = (12.0 * dpr).round() as usize;
        let pad_x = (10.0 * dpr).round() as usize;
        let char_w = (7.2 * dpr).round() as usize;
        let dot_extra = if waiting { (14.0 * dpr).round() as usize } else { 0 };
        let pw = (pad_x * 2 + text_len * char_w + dot_extra).min(w.saturating_sub(margin * 2));
        let ph = (26.0 * dpr).round() as usize;
        if pw < 20 || ph < 12 || w < pw + margin || h < ph + margin {
            return None;
        }
        Some((w - margin - pw, h - margin - ph, pw, ph))
    }

    /// Fills the interior tint, 2px dashed border, and opaque rounded pill background into `buf`.
    /// Returns the pill rect `(px, py, pw, ph)` so GDI can render crisp text on top of the opaque pill.
    pub(super) fn rasterize_frame(
        buf: &mut [u8],
        w: usize,
        h: usize,
        dpr: f64,
        accent: [u8; 3],
        text_len: usize,
        waiting: bool,
    ) -> Option<(usize, usize, usize, usize)> {
        let fill_a: u8 = 26;   // ~10% tint
        let border_a: u8 = 190; // ~75% dashed border
        let border = (2.0 * dpr).round().max(1.0) as usize;
        let dash = (7.0 * dpr).round().max(4.0) as usize;
        let gap = (5.0 * dpr).round().max(3.0) as usize;
        let period = dash + gap;

        // 1. Soft translucent interior fill
        let fb = ((accent[2] as u16 * fill_a as u16 + 127) / 255) as u8;
        let fg = ((accent[1] as u16 * fill_a as u16 + 127) / 255) as u8;
        let fr = ((accent[0] as u16 * fill_a as u16 + 127) / 255) as u8;
        for chunk in buf.as_chunks_mut::<4>().0 {
            chunk[0] = fb;
            chunk[1] = fg;
            chunk[2] = fr;
            chunk[3] = fill_a;
        }

        // 2. Dashed border on all 4 edges
        for y in 0..h {
            let top_or_bottom = y < border || y >= h.saturating_sub(border);
            if top_or_bottom {
                for x in 0..w {
                    if (x % period) < dash {
                        put_px(buf, w, h, x, y, accent, border_a);
                    }
                }
            } else if (y % period) < dash {
                for b in 0..border {
                    put_px(buf, w, h, b, y, accent, border_a);
                    put_px(buf, w, h, w.saturating_sub(1 + b), y, accent, border_a);
                }
            }
        }

        // 3. Bottom-right opaque rounded badge pill
        let pill = pill_bounds(w, h, dpr, text_len, waiting)?;
        let (px, py, pw, ph) = pill;
        let r = (6.0 * dpr).round().min((ph / 2) as f64) as isize;
        let r2 = r * r;
        for dy in 0..ph {
            for dx in 0..pw {
                let cx = if (dx as isize) < r {
                    r - 1 - dx as isize
                } else if dx >= pw.saturating_sub(r as usize) {
                    dx as isize - (pw as isize - r)
                } else {
                    0
                };
                let cy = if (dy as isize) < r {
                    r - 1 - dy as isize
                } else if dy >= ph.saturating_sub(r as usize) {
                    dy as isize - (ph as isize - r)
                } else {
                    0
                };
                if cx * cx + cy * cy <= r2 {
                    put_px(buf, w, h, px + dx, py + dy, accent, 255);
                }
            }
        }

        // 4. Optional active green waiting dot inside left side of pill
        if waiting {
            let dot_r = (3.0 * dpr).round().max(2.0) as isize;
            let dot_cx = (px + (11.0 * dpr).round() as usize) as isize;
            let dot_cy = (py + ph / 2) as isize;
            for dy in -dot_r..=dot_r {
                for dx in -dot_r..=dot_r {
                    if dx * dx + dy * dy <= dot_r * dot_r {
                        put_px(buf, w, h, (dot_cx + dx) as usize, (dot_cy + dy) as usize, [52, 211, 153], 255);
                    }
                }
            }
        }

        Some(pill)
    }

    unsafe fn paint_and_show(hwnd: HWND, spec: &GhostSpec) {
        let w = spec.w.max(2) as usize;
        let h = spec.h.max(2) as usize;
        let dpr = spec.dpr.clamp(1.0, 4.0);

        let screen_dc = GetDC(None);
        let mem_dc = CreateCompatibleDC(Some(screen_dc));
        let mut bits: *mut c_void = std::ptr::null_mut();
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w as i32,
                biHeight: -(h as i32), // top-down DIB
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let bmp: HBITMAP = match CreateDIBSection(Some(mem_dc), &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
            Ok(b) if !bits.is_null() => b,
            _ => {
                let _ = DeleteDC(mem_dc);
                let _ = ReleaseDC(None, screen_dc);
                return;
            }
        };
        let old_bmp = SelectObject(mem_dc, bmp.into());
        let buf = std::slice::from_raw_parts_mut(bits as *mut u8, w * h * 4);
        let pill = rasterize_frame(buf, w, h, dpr, spec.accent, spec.text.chars().count(), spec.waiting);

        // Draw crisp monospace text inside the opaque badge pill, then restore alpha = 255 on GDI-touched pixels.
        if let Some((px, py, pw, ph)) = pill {
            let font_h = -((11.5 * dpr).round() as i32);
            let font: HFONT = CreateFontW(
                font_h,
                0,
                0,
                0,
                FW_SEMIBOLD.0 as i32,
                0,
                0,
                0,
                DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS,
                CLIP_DEFAULT_PRECIS,
                CLEARTYPE_QUALITY,
                (FIXED_PITCH.0 | FF_MODERN.0) as u32,
                w!("Consolas"),
            );
            let old_font = SelectObject(mem_dc, font.into());
            SetBkMode(mem_dc, TRANSPARENT);
            let luma = 0.299 * spec.accent[0] as f32 + 0.587 * spec.accent[1] as f32 + 0.114 * spec.accent[2] as f32;
            let text_color = if luma > 165.0 { COLORREF(0x0018_181B) } else { COLORREF(0x00FF_FFFF) };
            SetTextColor(mem_dc, text_color);
            let dot_shift = if spec.waiting { (14.0 * dpr).round() as i32 } else { 0 };
            let mut rc = RECT {
                left: px as i32 + dot_shift,
                top: py as i32,
                right: (px + pw) as i32,
                bottom: (py + ph) as i32,
            };
            let mut wide: Vec<u16> = spec.text.encode_utf16().collect();
            DrawTextW(mem_dc, &mut wide, &mut rc, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
            SelectObject(mem_dc, old_font);
            let _ = DeleteObject(font.into());

            // GDI DrawTextW zeroes the alpha byte of rendered glyphs; restore alpha = 255 inside the opaque pill interior.
            let pad = (4.0 * dpr).round() as usize;
            let y0 = py + pad.min(ph / 2);
            let y1 = (py + ph).saturating_sub(pad.min(ph / 2));
            let x0 = px + pad.min(pw / 2);
            let x1 = (px + pw).saturating_sub(pad.min(pw / 2));
            for y in y0..y1 {
                for x in x0..x1 {
                    let idx = (y * w + x) * 4;
                    if buf[idx + 3] == 0 {
                        buf[idx + 3] = 255;
                    }
                }
            }
        }

        let pt_dst = POINT { x: spec.x, y: spec.y };
        let pt_src = POINT { x: 0, y: 0 };
        let size = SIZE { cx: w as i32, cy: h as i32 };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        let _ = UpdateLayeredWindow(
            hwnd,
            Some(screen_dc),
            Some(&pt_dst),
            Some(&size),
            Some(mem_dc),
            Some(&pt_src),
            COLORREF(0),
            Some(&blend),
            ULW_ALPHA,
        );
        let _ = SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
        );
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);

        SelectObject(mem_dc, old_bmp);
        let _ = DeleteObject(bmp.into());
        let _ = DeleteDC(mem_dc);
        let _ = ReleaseDC(None, screen_dc);
    }
}

/// Shows or updates the native PiP resize ghost at logical CSS screen coordinates `(x, y, w, h)`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn pip_ghost_show(
    app: tauri::AppHandle,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    dpr: f64,
    text: String,
    waiting: bool,
    accent_rgb: Option<[u8; 3]>,
) {
    #[cfg(windows)]
    {
        let _ = app;
        let scale = if dpr.is_finite() && dpr > 0.0 { dpr.clamp(1.0, 4.0) } else { 1.0 };
        win32::show(win32::GhostSpec {
            x: (x * scale).round() as i32,
            y: (y * scale).round() as i32,
            w: (w * scale).round().max(2.0) as i32,
            h: (h * scale).round().max(2.0) as i32,
            dpr: scale,
            text,
            waiting,
            accent: accent_rgb.unwrap_or([59, 130, 246]),
        });
    }
    #[cfg(not(windows))]
    {
        let _ = dpr; // both draw in logical pixels
        system::show(&app, Ghost { x, y, w, h, text, waiting, accent: accent_rgb.unwrap_or([59, 130, 246]) });
    }
}

/// Hides the native PiP resize ghost immediately.
#[tauri::command]
pub fn pip_ghost_hide(app: tauri::AppHandle) {
    hide_now(&app);
}

pub fn hide_now(app: &tauri::AppHandle) {
    #[cfg(windows)]
    {
        let _ = app;
        win32::hide();
    }
    #[cfg(not(windows))]
    system::hide(app);
}

#[cfg(all(test, windows))]
mod tests {
    use super::win32;

    #[test]
    fn dashed_border_and_badge_draw_cleanly() {
        let (w, h) = (320usize, 220usize);
        let mut buf = vec![0u8; w * h * 4];
        let pill = win32::rasterize_frame(&mut buf, w, h, 1.0, [59, 130, 246], 11, true);
        assert!(pill.is_some());
        // Corner (0, 0) is part of the first dash -> border alpha (190)
        assert_eq!(buf[3], 190);
        // Interior pixel has translucent fill alpha (26)
        assert_eq!(buf[(50 * w + 50) * 4 + 3], 26);
        // Center of badge pill is fully opaque (255)
        let (px, py, pw, ph) = pill.unwrap();
        assert_eq!(buf[((py + ph / 2) * w + (px + pw / 2)) * 4 + 3], 255);
    }
}
