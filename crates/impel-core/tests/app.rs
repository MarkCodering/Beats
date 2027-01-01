//! The app from the outside, with an engine that says what each test tells it to.

use impel_core::{App, Config, Engine, Form, Options, Result, Stats};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    path::Path,
    sync::{mpsc, Arc, Mutex},
    time::Duration,
};

type Script = Arc<Mutex<(VecDeque<String>, Vec<String>)>>;
struct Actor(Script);

impl Engine for Actor {
    fn load(&self, _: &Path, _: u32) -> Result<()> {
        Ok(())
    }
    fn unload(&self) {}
    fn count(&self, text: &str) -> Result<usize> {
        Ok(text.len() / 4)
    }
    fn generate(&self, prompt: &str, _: Options, mut on: Box<dyn FnMut(&str) -> bool + Send>) -> Result<Stats> {
        let line = {
            let mut s = self.0.lock().unwrap();
            s.1.push(prompt.into());
            s.0.pop_front().unwrap_or_else(|| "NONE".into())
        };
        for piece in line.split_inclusive(' ') {
            if !on(piece) {
                break;
            }
            if line.starts_with("slow") {
                std::thread::sleep(Duration::from_millis(20));
            }
        }
        Ok(Stats::default())
    }
}

struct Stage {
    app: App,
    script: Script,
    news: mpsc::Receiver<Value>,
    dir: tempfile::TempDir,
}

fn stage(lines: &[&str]) -> Stage {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("engines")).unwrap();
    std::fs::write(dir.path().join("engines/Qwen3.5-2B-Q4_K_M.gguf"), "").unwrap();
    let script: Script = Arc::new(Mutex::new((lines.iter().map(|s| s.to_string()).collect(), vec![])));
    let (tx, news) = mpsc::channel();
    let tx = Mutex::new(tx);
    let config = Config { dir: dir.path().into(), form: Form::Phone, device: "this iPhone".into(), memory_gb: 6. };
    let app = App::open(config, Box::new(Actor(script.clone())), Box::new(move |v| drop(tx.lock().unwrap().send(v)))).unwrap();
    Stage { app, script, news, dir }
}

impl Stage {
    fn call(&self, cmd: &str, a: Value) -> Value {
        self.app.call(cmd, &a).unwrap_or_else(|e| panic!("{cmd}: {e}"))
    }
    fn refuse(&self, cmd: &str, a: Value) -> String {
        self.app.call(cmd, &a).unwrap_err().to_string()
    }
    fn wait(&self, kind: &str) -> Value {
        loop {
            let v = self.news.recv_timeout(Duration::from_secs(5)).unwrap_or_else(|_| panic!("no {kind}"));
            if v["type"] == kind {
                return v;
            }
        }
    }
    fn ask(&self, a: Value) -> Value {
        let thread = self.call("send", a)["threadId"].clone();
        self.wait("done");
        let turns = self.call("thread", json!({"id": thread}));
        turns.as_array().unwrap().last().unwrap().clone()
    }
    fn file(&self, name: &str, body: &[u8]) -> i64 {
        use base64::Engine as _;
        let (a, b) = body.split_at(body.len() / 2);
        let e = |b| base64::prelude::BASE64_STANDARD.encode(b);
        self.call("upload", json!({"id": name, "part": 0, "data": e(a), "last": false}));
        self.call("upload", json!({"id": name, "part": 1, "data": e(b), "last": true, "name": name, "mime": "", "projectId": null}))["id"].as_i64().unwrap()
    }
    fn prompt(&self, n: usize) -> String {
        self.script.lock().unwrap().1[n].clone()
    }
}

#[test]
fn an_answer_uses_memory_and_files_and_is_kept() {
    let s = stage(&["Two months.", "Yes."]);
    s.call("settings", json!({"learn": false, "name": "Ines"}));
    s.call("memory_add", json!({"group": "Home", "text": "Landlord is Mr Okafor", "source": "First run"}));
    let f = s.file("Lease 2027.txt", b"Notice is two months.");
    let t = s.ask(json!({"text": "What notice must I give my landlord?", "files": [f]}));
    assert_eq!((t["answer"].as_str(), t["status"].as_str()), (Some("Two months."), Some("done")));
    assert_eq!(t["trace"]["memories"], json!(["Landlord is Mr Okafor"]));
    assert_eq!(t["trace"]["sources"], json!(["Lease 2027.txt"]));
    let p = s.prompt(0);
    assert!(p.contains("goes by Ines") && p.contains("Notice is two months.") && p.contains("this iPhone"));

    // The second question must begin with exactly what was read the first time.
    let thread = s.call("state", json!({}))["threads"][0]["id"].clone();
    s.ask(json!({"threadId": thread, "text": "Really?"}));
    assert!(s.prompt(1).starts_with(&format!("{p}Two months.<|im_end|>\n")));
}

#[test]
fn a_picture_is_kept_but_never_pretended_to_be_seen() {
    let s = stage(&["I cannot see it."]);
    let f = s.file("boat.png", b"\x89PNG");
    let t = s.ask(json!({"text": "", "files": [f]}));
    assert!(t["trace"]["notes"][0].as_str().unwrap().contains("cannot see pictures"));
    assert!(s.prompt(0).contains("cannot see pictures"));
}

#[test]
fn a_file_that_is_too_long_says_how_much_was_read() {
    let s = stage(&["Long."]);
    let f = s.file("book.txt", "All work and no play. ".repeat(9000).as_bytes());
    let g = s.file("note.txt", b"A short note.");
    let t = s.ask(json!({"text": "Sum up", "files": [f, g]}));
    let notes = t["trace"]["notes"].to_string();
    assert!(notes.contains("Only the first") && notes.contains("book.txt") && !notes.contains("note.txt"), "{notes}");
    assert!(s.prompt(0).len() / 4 < 8192 - 700 && s.prompt(0).contains("A short note."));
}

#[test]
fn tools_run_and_the_answer_goes_on() {
    let s = stage(&["Let me see.\n```tool\n{\"tool\":\"calculate\",\"args\":{\"expression\":\"80*12\"}}\n``` and more", "It is 960."]);
    let t = s.ask(json!({"text": "What is 80 times 12?"}));
    assert_eq!(t["answer"], "Let me see.\n\nIt is 960.");
    assert_eq!(t["trace"]["tools"], json!(["Calculator"]));
    assert!(s.prompt(1).contains("Result of the tool:\n960"));
}

const PAGE: &str = "```tool\n{\"tool\":\"read_page\",\"args\":{\"url\":\"https://impel.invalid/\"}}\n```";

#[test]
fn nothing_goes_online_without_a_yes() {
    let s = stage(&["Fine."]);
    s.ask(json!({"text": "hello"}));
    assert!(!s.prompt(0).contains("read_page"), "not on offer until it is asked for");

    let s = stage(&[PAGE, "I did not open it."]);
    let a = s.call("send", json!({"text": "Read it", "chips": ["@Web page"]}));
    let q = s.wait("approve");
    assert_eq!((q["detail"].as_str(), q["net"].as_bool()), (Some("https://impel.invalid/"), Some(true)));
    s.call("approve", json!({"id": 999, "yes": true}));
    s.call("approve", json!({"id": q["id"], "yes": false}));
    s.wait("done");
    assert!(s.prompt(1).contains("the person said no"));
    assert_eq!(s.call("thread", json!({"id": a["threadId"]}))[0]["trace"]["tools"], json!([]));
}

#[test]
fn stopping_keeps_what_was_written_and_frees_the_engine() {
    let s = stage(&[&"slow ".repeat(500), "Next."]);
    let a = s.call("send", json!({"text": "Go on"}));
    s.wait("token");
    assert!(s.refuse("send", json!({"text": "Another"})).contains("still answering"));
    s.call("stop", json!({}));
    s.wait("done");
    let t = s.call("thread", json!({"id": a["threadId"]}));
    assert_eq!(t[0]["status"], "stopped");
    assert!(t[0]["answer"].as_str().unwrap().starts_with("slow"));
    assert_eq!(s.ask(json!({"text": "Another"}))["answer"], "Next.");

    let s = stage(&[PAGE]);
    s.call("send", json!({"text": "Read it", "chips": ["@Web page"]}));
    s.wait("approve");
    s.call("stop", json!({}));
    s.wait("done");
}

#[test]
fn it_learns_once_and_can_be_told_to_forget() {
    let s = stage(&["Eight.", "Taste: Bakes on Saturdays", "Nine.", "Taste: Bakes on Saturdays."]);
    s.call("send", json!({"text": "I bake on Saturdays. When do I start?"}));
    s.wait("learned");
    let m = s.call("state", json!({}))["memories"].clone();
    assert_eq!((m.as_array().unwrap().len(), m[0]["text"].as_str()), (1, Some("Bakes on Saturdays")));
    s.ask(json!({"text": "And if I bake later?"}));
    s.ask(json!({"text": "What is a monad?"}));
    assert_eq!(s.call("state", json!({}))["memories"].as_array().unwrap().len(), 1);
    s.call("memory_drop", json!({"id": m[0]["id"]}));
    assert_eq!(s.call("state", json!({}))["memories"], json!([]));
}

#[test]
fn a_drawing_goes_to_the_vault_and_deleting_removes_the_file() {
    let s = stage(&["Here.\n```svg\n<svg viewBox=\"0 0 9 9\"><circle r=\"3\"/></svg>\n```"]);
    s.call("settings", json!({"learn": false}));
    s.ask(json!({"text": "Draw a circle"}));
    let v = s.call("state", json!({}))["vault"][0].clone();
    assert_eq!((v["name"].as_str(), v["madeBy"].as_str()), (Some("Draw a circle.svg"), Some("impel")));
    let file = s.dir.path().join("vault").join(v["file"].as_str().unwrap());
    assert!(file.is_file());
    s.call("item_drop", json!({"id": v["id"]}));
    assert!(!file.exists());
}

#[test]
fn a_task_runs_in_its_own_chat_and_never_waits_for_a_yes() {
    let s = stage(&["```tool\n{\"tool\":\"schedule_task\",\"args\":{}}\n```", "Brief.", "Again."]);
    assert!(s.refuse("task_add", json!({"ask": "x", "days": 0, "time": "09:00"})).contains("day"));
    let id = s.call("task_add", json!({"ask": "Tell me three things", "days": 127, "time": "09:00"}));
    let thread = s.call("task_run", json!({"id": id}));
    s.wait("done");
    let t = s.call("thread", json!({"id": thread}));
    assert_eq!(t[0]["answer"], "Brief.");
    assert!(t[0]["trace"]["notes"][0].as_str().unwrap().contains("needs your yes"));
    assert_eq!(s.call("task_run", json!({"id": id})), thread);
    s.wait("done");
}

#[test]
fn projects_extensions_and_erasing() {
    let s = stage(&["Ok."]);
    let p = s.call("project_add", json!({"name": "Alder Street"}));
    s.call("project_save", json!({"id": p, "name": "Alder Street", "instructions": "Amounts in pounds.", "ownMemory": true}));
    s.call("extension_add", json!({"kind": "skill", "name": "Weekly letter", "body": "Write it as a letter."}));
    assert!(s.refuse("extension_add", json!({"kind": "skill", "name": "weekly letter", "body": "x"})).contains("already"));
    assert!(s.refuse("extension_add", json!({"kind": "mcp", "name": "Shell", "body": "npx thing"})).contains("phone"));
    s.ask(json!({"text": "Hello", "projectId": p, "chips": ["@Weekly letter", "/plan"]}));
    let q = s.prompt(0);
    assert!(q.contains("Amounts in pounds.") && q.contains("Write it as a letter.") && q.contains("task list of concrete steps"));
    s.call("project_drop", json!({"id": p}));
    assert_eq!(s.call("state", json!({}))["threads"][0]["projectId"], Value::Null);

    s.file("a.txt", b"hi there");
    s.call("erase", json!({}));
    let st = s.call("state", json!({}));
    assert_eq!((&st["threads"], &st["vault"], &st["settings"]["onboarded"]), (&json!([]), &json!([]), &json!(false)));
    assert_eq!(std::fs::read_dir(s.dir.path().join("vault")).unwrap().count(), 0);
    assert!(st["extensions"].as_array().unwrap().iter().all(|e| e["builtin"] == true));
    assert_eq!(st["engines"].as_array().unwrap().len(), 2, "no computer-sized engine on a phone");
}

#[test]
fn hearing_runs_end_to_end() {
    use base64::Engine as _;
    let s = stage(&[]);
    let from = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/ears");
    assert!(s.refuse("hear", json!({"data": ""})).contains("Install Hearing"));
    for f in std::fs::read_dir(from).unwrap().flatten() {
        std::fs::copy(f.path(), s.dir.path().join("engines").join(f.file_name())).unwrap();
    }
    let pcm: Vec<u8> = (0..32000).flat_map(|i| (((i as f32 * 0.17).sin() * 9000.) as i16).to_le_bytes()).collect();
    let data = base64::prelude::BASE64_STANDARD.encode(pcm);
    // Random weights are never sure of anything, so what comes back is silence; what matters is that it came back.
    assert!(s.call("hear", json!({"data": data}))["text"].is_string());
}
