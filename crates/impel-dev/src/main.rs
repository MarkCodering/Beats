//! `cargo run -p impel-dev -- --dir /tmp/impel [--phone] [--actor]`
//!
//! Serves the same calls and events that the Tauri shell does, on 127.0.0.1:4517, to pages on
//! this computer only. `--actor` replaces the model with one that recites prepared answers, for
//! looking at screens without a download. None of this is part of the app people install.

use impel_core::{App, Config, Engine, Form, Options, Result, Stats};
use serde_json::{json, Value};
use std::{
    io::Write,
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::Duration,
};
use tiny_http::{Header, Method, Request, Response, Server};

struct Actor;

const LINES: [(&str, &str); 7] = [
    ("compare", include_str!("../lines/lease.md")),
    ("power", include_str!("../lines/power.md")),
    ("saturday", include_str!("../lines/bread.md")),
    ("test", include_str!("../lines/test.md")),
    ("draw", include_str!("../lines/draw.md")),
    ("landlord", include_str!("../lines/mail.md")),
    ("read this page", "```tool\n{\"tool\":\"read_page\",\"args\":{\"url\":\"https://example.com/lease-rules\"}}\n```"),
];

impl Engine for Actor {
    fn load(&self, _: &Path, _: u32) -> Result<()> {
        Ok(())
    }
    fn unload(&self) {}
    fn count(&self, text: &str) -> Result<usize> {
        Ok(text.len() / 4)
    }
    fn generate(&self, prompt: &str, o: Options, mut on: Box<dyn FnMut(&str) -> bool + Send>) -> Result<Stats> {
        let ask = prompt.rsplit("<|im_start|>user\n").next().unwrap_or_default().to_lowercase();
        let ask = ask.split("<|im_end|>").next().unwrap_or_default();
        let lesson = o.temperature == 0.;
        let line = if lesson {
            if ask.contains("lease") { "Home: Lease renews on 1 March" } else { "NONE" }
        } else {
            let last = ask.trim().lines().last().unwrap_or_default();
            LINES.iter().find(|(k, _)| last.contains(k)).map_or("This is a prepared line from the development server. **No model is running.**", |l| l.1)
        };
        thread::sleep(Duration::from_millis(if lesson { 50 } else { 500 }));
        for piece in line.split_inclusive(' ') {
            if !on(piece) {
                break;
            }
            thread::sleep(Duration::from_millis(18));
        }
        Ok(Stats::default())
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let has = |f: &str| args.iter().any(|a| a == f);
    let value = |f: &str| args.iter().position(|a| a == f).and_then(|i| args.get(i + 1)).cloned();
    let dir = PathBuf::from(value("--dir").unwrap_or_else(|| "target/impel-dev".into()));
    let phone = has("--phone");
    let actor = has("--actor");
    if actor {
        // An empty file is enough for the app to count an engine as installed.
        std::fs::create_dir_all(dir.join("engines")).expect("a folder to work in");
        if !has("--bare") {
            std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(dir.join("engines/Qwen3.5-2B-Q4_K_M.gguf"))
                .expect("a stand-in engine");
        }
    }

    let screens: Arc<Mutex<Vec<mpsc::Sender<String>>>> = Arc::default();
    let to = screens.clone();
    let sink = Box::new(move |v: Value| to.lock().unwrap().retain(|s| s.send(format!("data: {v}\n\n")).is_ok()));
    let engine: Box<dyn Engine> = if actor {
        Box::new(Actor)
    } else {
        #[cfg(feature = "engines")]
        { Box::new(impel_core::Llama::default()) }
        #[cfg(not(feature = "engines"))]
        panic!("Use --actor or build with the engines feature.");
    };
    let device = value("--device").unwrap_or_else(|| if phone { "this iPhone" } else if cfg!(target_os = "macos") { "this Mac" } else { "this PC" }.into());
    let config = Config { dir, form: if phone { Form::Phone } else { Form::Computer }, device, memory_gb: if phone { 7.5 } else { 16. } };
    let app = App::open(config, engine, sink).expect("the app to open");

    let port = value("--port").map_or(4517, |v| v.parse::<u16>().expect("a valid port"));
    let server = Server::http(("127.0.0.1", port)).expect("an available local port");
    println!("Beats’ core is at http://127.0.0.1:{port}");
    for req in server.incoming_requests() {
        let (app, screens) = (app.clone(), screens.clone());
        thread::spawn(move || serve(&app, &screens, req));
    }
}

fn header(k: &str, v: &str) -> Header {
    Header::from_bytes(k, v).expect("a plain header")
}

/// A page elsewhere on the web must not be able to talk to this server through the browser.
fn local(req: &Request) -> Option<String> {
    let get = |k: &'static str| req.headers().iter().find(|h| h.field.equiv(k)).map(|h| h.value.to_string());
    let here = |h: &str| ["localhost", "127.0.0.1"].contains(&h.split(':').next().unwrap_or_default());
    if !get("Host").is_some_and(|h| here(&h)) {
        return None;
    }
    match get("Origin") {
        None => Some(String::new()),
        Some(o) => o.strip_prefix("http://").is_some_and(here).then_some(o),
    }
}

fn serve(app: &App, screens: &Mutex<Vec<mpsc::Sender<String>>>, mut req: Request) {
    let Some(origin) = local(&req) else {
        let _ = req.respond(Response::from_string("Only for pages on this computer.").with_status_code(403));
        return;
    };
    let allow = [header("Access-Control-Allow-Origin", if origin.is_empty() { "null" } else { &origin }), header("Access-Control-Allow-Headers", "content-type")];
    let url = req.url().to_string();
    if *req.method() == Method::Options {
        let mut r = Response::empty(204);
        allow.into_iter().for_each(|h| r.add_header(h));
        let _ = req.respond(r);
    } else if let Some(cmd) = url.strip_prefix("/call/") {
        let mut body = String::new();
        let _ = req.as_reader().read_to_string(&mut body);
        let args = serde_json::from_str(&body).unwrap_or(json!({}));
        let (code, out) = match app.call(cmd, &args) {
            Ok(v) => (200, v),
            Err(e) => (400, json!(e.to_string())),
        };
        let mut r = Response::from_string(out.to_string()).with_status_code(code);
        allow.into_iter().for_each(|h| r.add_header(h));
        r.add_header(header("Content-Type", "application/json"));
        let _ = req.respond(r);
    } else if url == "/news" {
        let (tx, rx) = mpsc::channel();
        screens.lock().unwrap().push(tx);
        // tiny_http buffers what it sends, so write the stream by hand.
        let mut w = req.into_writer();
        let head = format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\nAccess-Control-Allow-Origin: {origin}\r\n\r\n: hello\n\n");
        if w.write_all(head.as_bytes()).and_then(|()| w.flush()).is_ok() {
            while let Ok(m) = rx.recv() {
                if w.write_all(m.as_bytes()).and_then(|()| w.flush()).is_err() {
                    break;
                }
            }
        }
    } else if let Some(file) = url.strip_prefix("/vault/").filter(|f| !f.contains(['/', '\\'])) {
        match std::fs::read(app.vault_dir().join(file)) {
            Ok(b) => {
                let kind = if file.ends_with(".svg") { "image/svg+xml" } else { "application/octet-stream" };
                let _ = req.respond(Response::from_data(b).with_header(header("Content-Type", kind)));
            }
            Err(_) => drop(req.respond(Response::empty(404))),
        }
    } else {
        let _ = req.respond(Response::empty(404));
    }
}
