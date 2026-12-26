// The backend's way to the desktop session, off Windows: a socket only this user can open (`~/.opendex/run/shell.sock`, in a folder
// of mode 0700). The backend is a plain process; what needs AppKit or GTK is asked of the shell here. Today that is the clipboard.
//
// One request per line, JSON, followed by `len` raw bytes when it carries content; the answer has the same form:
//   {"op":"sequence"}              → {"ok":true,"value":17}
//   {"op":"read"}                  → {"ok":true,"kind":"text","private":false,"len":5}hello
//   {"op":"write_text","len":5}hello  → {"ok":true}
//   {"op":"phone","id":"…","here":true} → {"ok":true}: from the remote control process, whether a phone's app is here (arrival.rs)
// The other side: backend/app/clipboard/shell_pc.py and backend/opendex_remote/posix.py.

use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::PathBuf;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::clipboard::{self, MAX_BYTES};

#[derive(Deserialize, Debug)]
struct Request {
    op: String,
    #[serde(default)]
    len: usize,
    #[serde(default)]
    id: String,
    #[serde(default)]
    here: bool,
}

fn socket_path(app: &AppHandle) -> std::io::Result<PathBuf> {
    let home = app.path().home_dir().map_err(std::io::Error::other)?;
    let folder = home.join(".opendex").join("run");
    std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&folder)?;
    std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o700))?; // it may have been there with other rights
    Ok(folder.join("shell.sock"))
}

pub fn serve(app: &AppHandle) {
    let listener = socket_path(app).and_then(|path| {
        let _ = std::fs::remove_file(&path); // a run that was killed leaves it; only one shell runs at a time (single instance)
        UnixListener::bind(path)
    });
    let listener = match listener {
        Ok(listener) => listener,
        Err(err) => {
            log::warn!("[shell-link] the clipboard will not be shared with the phone: {err}");
            return;
        }
    };
    let app = app.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let app = app.clone();
            std::thread::spawn(move || {
                let _ = talk(&app, stream);
            });
        }
    });
}

fn talk(app: &AppHandle, stream: UnixStream) -> std::io::Result<()> {
    let mut out = stream.try_clone()?;
    let mut lines = BufReader::new(stream);
    loop {
        let mut line = String::new();
        if (&mut lines).take(4096).read_line(&mut line)? == 0 {
            return Ok(()); // the backend is gone
        }
        let request: Request = serde_json::from_str(&line)?;
        if request.len > MAX_BYTES {
            return Err(std::io::ErrorKind::InvalidData.into());
        }
        let mut body = vec![0; request.len];
        lines.read_exact(&mut body)?;
        let (mut head, data) = answer(app, &request, &body);
        if !data.is_empty() {
            head["len"] = json!(data.len());
        }
        let mut reply = serde_json::to_vec(&head)?;
        reply.push(b'\n');
        reply.extend_from_slice(&data);
        out.write_all(&reply)?;
    }
}

fn answer(app: &AppHandle, request: &Request, body: &[u8]) -> (Value, Vec<u8>) {
    let done = |result: Result<(), String>| match result {
        Ok(()) => (json!({ "ok": true }), Vec::new()),
        Err(err) => (json!({ "ok": false, "error": err }), Vec::new()),
    };
    match request.op.as_str() {
        "phone" => {
            crate::arrival::hear(&request.id, request.here);
            done(Ok(()))
        }
        "sequence" => (json!({ "ok": true, "value": clipboard::sequence() }), Vec::new()),
        "read" => match clipboard::read(app) {
            Ok(content) => (json!({ "ok": true, "kind": content.kind.name(), "private": content.private }), content.data),
            Err(err) => done(Err(err)),
        },
        "write_text" => done(std::str::from_utf8(body).map_err(|e| e.to_string()).and_then(|text| clipboard::write_text(app, text))),
        "write_image" => done(clipboard::write_image(app, body)),
        _ => done(Err("unknown request".into())),
    }
}
