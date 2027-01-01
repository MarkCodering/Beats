//! The app itself: everything a screen can ask for, and the work that carries on behind it.

use crate::{
    catalog::{self, Model},
    engine::{Engine, Options},
    error::{Error, Result},
    mcp, memory,
    prompt::{self, Role},
    schedule,
    speech::Ears,
    store::{Extension, FileRef, Learned, NewItem, Settings, Store, Trace, Turn},
    tools::{self, Offer},
    vault,
};
use base64::{prelude::BASE64_STANDARD, Engine as _};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering::SeqCst},
        mpsc::{channel, RecvTimeoutError, Sender},
        Arc, Mutex, MutexGuard, Weak,
    },
    thread,
    time::{Duration, Instant},
};

/// Where news goes. Each piece is a JSON object with a `type`.
pub type Sink = Box<dyn Fn(Value) + Send + Sync>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Form {
    Phone,
    Computer,
}

pub struct Config {
    /// A folder only this app writes to.
    pub dir: PathBuf,
    pub form: Form,
    /// How the app names the device it is on, such as "this iPhone".
    pub device: String,
    pub memory_gb: f32,
}

#[derive(Clone)]
pub struct App(Arc<Inner>);

struct Inner {
    config: Config,
    store: Store,
    engine: Box<dyn Engine>,
    sink: Sink,
    /// The turn being written, if any.
    busy: Mutex<Option<i64>>,
    /// Held by whatever is using the engine.
    work: Mutex<()>,
    stop: AtomicBool,
    /// Asks a lesson being learned in the background to give way.
    hush: AtomicBool,
    question: Mutex<Option<(u64, Sender<bool>)>>,
    questions: AtomicU64,
    fetching: Mutex<HashMap<String, (Arc<AtomicBool>, u64)>>,
    uploads: Mutex<HashMap<String, (PathBuf, fs::File, u64)>>,
    ears: Mutex<Option<Ears>>,
    servers: Mutex<HashMap<i64, mcp::Client>>,
}

const MOST_UPLOAD: u64 = 200 << 20;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn arg<T: for<'a> Deserialize<'a>>(args: &Value, key: &str) -> Result<T> {
    serde_json::from_value(args[key].clone()).map_err(|e| Error::say(format!("“{key}” is missing or wrong. ({e})")))
}

impl App {
    pub fn open(config: Config, engine: Box<dyn Engine>, sink: Sink) -> Result<Self> {
        for d in ["vault", "engines", "tmp"] {
            fs::create_dir_all(config.dir.join(d))?;
        }
        // Uploads that were cut short by the app closing.
        for f in fs::read_dir(config.dir.join("tmp"))?.flatten() {
            let _ = fs::remove_file(f.path());
        }
        let store = Store::open(&config.dir.join("impel.db"))?;
        for e in tools::builtins() {
            store.put_extension(&e)?;
        }
        let app = Self(Arc::new(Inner {
            config,
            store,
            engine,
            sink,
            busy: Mutex::default(),
            work: Mutex::default(),
            stop: AtomicBool::default(),
            hush: AtomicBool::default(),
            question: Mutex::default(),
            questions: AtomicU64::default(),
            fetching: Mutex::default(),
            uploads: Mutex::default(),
            ears: Mutex::default(),
            servers: Mutex::default(),
        }));
        let weak = Arc::downgrade(&app.0);
        thread::spawn(move || tick(weak));
        Ok(app)
    }

    /// Where the Vault keeps its files, for a screen that wants to show one.
    pub fn vault_dir(&self) -> PathBuf {
        self.0.config.dir.join("vault")
    }

    /// Does one thing a screen asked for.
    pub fn call(&self, cmd: &str, a: &Value) -> Result<Value> {
        let i = &self.0;
        let s = &i.store;
        let id = || arg::<i64>(a, "id");
        let text = |k: &str| arg::<String>(a, k).map(|t| t.trim().to_string());
        let done = Ok(Value::Null);
        // These answer a question or report in their own way. Everything below them changes something.
        match cmd {
            "state" => return i.state(),
            "thread" => return Ok(json!(s.turns(id()?)?)),
            "send" => {
                let ask: Ask = serde_json::from_value(a.clone())?;
                return i.send(ask, false);
            }
            "again" => return i.again(id()?),
            "stop" => {
                i.stop.store(true, SeqCst);
                lock(&i.question).take();
                return done;
            }
            "approve" => {
                let mut q = lock(&i.question);
                if q.as_ref().is_some_and(|(n, _)| json!(n) == a["id"]) {
                    if let Some((_, tx)) = q.take() {
                        let _ = tx.send(arg(a, "yes")?);
                    }
                }
                return done;
            }
            "install" => return i.install(&text("id")?).map(|()| Value::Null),
            "cancel" => {
                if let Some((stop, _)) = lock(&i.fetching).get(&text("id")?) {
                    stop.store(true, SeqCst);
                }
                return done;
            }
            "hear" => {
                let pcm = BASE64_STANDARD.decode(text("data")?).map_err(|_| Error::say("The sound arrived damaged."))?;
                let pcm: Vec<f32> = pcm.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.).collect();
                return Ok(json!({"text": i.hear(&pcm)?}));
            }
            "wake" => {
                let i = i.clone();
                thread::spawn(move || i.owed());
                return done;
            }
            "upload" => {
                if let Some(v) = i.upload(a)? {
                    i.changed();
                    return Ok(v);
                }
                return done;
            }
            _ => {}
        }
        let out = match cmd {
            "settings" => {
                let mut now = serde_json::to_value(s.settings()?)?;
                if let (Some(now), Some(new)) = (now.as_object_mut(), a.as_object()) {
                    now.extend(new.clone());
                }
                s.save_settings(&serde_json::from_value(now)?)?;
                Value::Null
            }
            "remove" => {
                let m = i.model(&text("id")?)?;
                let _busy = lock(&i.work);
                if m.id == "ears" {
                    lock(&i.ears).take();
                } else {
                    i.engine.unload();
                }
                m.remove(&i.engines())?;
                Value::Null
            }
            "project_add" => json!(s.add_project(&text("name")?)?),
            "project_save" => {
                let name = text("name")?;
                s.save_project(id()?, if name.is_empty() { "Untitled" } else { &name }, &text("instructions")?, arg(a, "ownMemory")?)?;
                Value::Null
            }
            "project_drop" => json!(s.drop_project(id()?)?),
            "thread_move" => json!(s.move_thread(id()?, arg(a, "projectId")?)?),
            "thread_rename" => json!(s.rename_thread(id()?, &title(&text("title")?))?),
            "thread_drop" => json!(s.drop_thread(id()?)?),
            "memory_add" => {
                let (group, t) = (text("group")?, text("text")?);
                if t.is_empty() || !memory::GROUPS.contains(&group.as_str()) {
                    return Err(Error::say("There was nothing to keep."));
                }
                json!(s.add_memory(&group, &t, &text("source")?, None)?)
            }
            "memory_save" => json!(s.save_memory(id()?, &text("text")?)?),
            "memory_drop" => json!(s.drop_memory(id()?)?),
            "item_drop" => {
                if let Some(item) = s.item(id()?)? {
                    s.drop_item(item.id)?;
                    let _ = fs::remove_file(self.vault_dir().join(item.file));
                }
                Value::Null
            }
            "task_add" => {
                let (days, time, ask) = (arg::<u8>(a, "days")?, text("time")?, text("ask")?);
                if ask.is_empty() || !schedule::valid(days, &time) {
                    return Err(Error::say("Say what to do, and choose a day and a time."));
                }
                json!(s.add_task(&title(&ask), &ask, days, &time)?)
            }
            "task_enable" => json!(s.enable_task(id()?, arg(a, "on")?)?),
            "task_drop" => json!(s.drop_task(id()?)?),
            "task_run" => json!(i.run_task(id()?)?),
            "extension_add" => json!(i.add_extension(&text("kind")?, &text("name")?, &text("body")?)?),
            "extension_enable" => {
                let (id, on) = (id()?, arg(a, "on")?);
                s.enable_extension(id, on)?;
                lock(&i.servers).remove(&id);
                Value::Null
            }
            "extension_drop" => {
                lock(&i.servers).remove(&id()?);
                json!(s.drop_extension(id()?)?)
            }
            "extension_tools" => json!(i.server_tools(id()?)?),
            "erase" => {
                i.stop.store(true, SeqCst);
                i.hush.store(true, SeqCst);
                lock(&i.question).take();
                let _busy = lock(&i.work);
                s.erase()?;
                fs::remove_dir_all(self.vault_dir())?;
                fs::create_dir_all(self.vault_dir())?;
                for e in tools::builtins() {
                    s.put_extension(&e)?;
                }
                Value::Null
            }
            _ => return Err(Error::say(format!("Impel does not know how to “{cmd}”."))),
        };
        i.changed();
        Ok(out)
    }
}

/// Looks for work that is due, until the app closes.
fn tick(app: Weak<Inner>) {
    loop {
        thread::sleep(Duration::from_secs(15));
        let Some(i) = app.upgrade() else { return };
        i.owed();
    }
}

fn title(text: &str) -> String {
    let line = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("Untitled").trim();
    let mut t: String = line.chars().take(48).collect();
    if t.len() < line.len() {
        if let Some(at) = t.rfind(' ').filter(|at| *at > 20) {
            t.truncate(at);
        }
        t.push('…');
    }
    t
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Ask {
    thread_id: Option<i64>,
    project_id: Option<i64>,
    text: String,
    files: Vec<i64>,
    chips: Vec<String>,
    /// Part of a live conversation: keep it short and free of markup.
    spoken: bool,
}

struct Job {
    thread: i64,
    turn: Turn,
    spoken: bool,
    /// Nobody is there to approve anything.
    alone: bool,
}

/// Everything read before an answer starts.
struct Brief {
    prompt: String,
    offers: Vec<Offer>,
    options: Options,
}

impl Inner {
    fn tell(&self, v: Value) {
        (self.sink)(v);
    }

    fn changed(&self) {
        self.tell(json!({"type": "changed"}));
    }

    fn engines(&self) -> PathBuf {
        self.config.dir.join("engines")
    }

    fn phone(&self) -> bool {
        self.config.form == Form::Phone
    }

    fn state(&self) -> Result<Value> {
        let s = &self.store;
        let dir = self.engines();
        let fetching = lock(&self.fetching);
        let show = |m: &Model| -> Result<Value> {
            let mut v = serde_json::to_value(m)?;
            v["installed"] = json!(m.installed(&dir));
            v["got"] = json!(fetching.get(&m.id).map(|f| f.1));
            Ok(v)
        };
        let gb = self.config.memory_gb;
        // Reported memory is a little under what is on the box.
        let best = if gb > 14. && !self.phone() { "deep" } else if gb > 6.8 { "everyday" } else { "light" };
        Ok(json!({
            "settings": s.settings()?,
            "device": self.config.device,
            "phone": self.phone(),
            "engines": catalog::engines().iter().filter(|m| !self.phone() || m.id != "deep").map(show).collect::<Result<Vec<_>>>()?,
            "ears": show(&catalog::ears())?,
            "best": best,
            "projects": s.projects()?,
            "threads": s.threads()?,
            "memories": s.memories()?,
            "vault": s.items()?,
            "vaultDir": self.config.dir.join("vault"),
            "tasks": s.tasks()?,
            "extensions": s.extensions()?,
            "busy": *lock(&self.busy),
        }))
    }

    fn model(&self, id: &str) -> Result<Model> {
        catalog::engines().into_iter().chain([catalog::ears()]).find(|m| m.id == id).ok_or_else(|| Error::say("There is no engine by that name."))
    }

    // Downloads

    fn install(self: &Arc<Self>, id: &str) -> Result<()> {
        let m = self.model(id)?;
        let stop = Arc::new(AtomicBool::new(false));
        {
            let mut f = lock(&self.fetching);
            if f.contains_key(id) || m.installed(&self.engines()) {
                return Ok(());
            }
            f.insert(id.into(), (stop.clone(), 0));
        }
        let i = self.clone();
        thread::spawn(move || {
            let out = m.install(&i.engines(), &stop, |got| {
                if let Some(f) = lock(&i.fetching).get_mut(&m.id) {
                    f.1 = got;
                }
                i.tell(json!({"type": "download", "id": m.id, "got": got}));
            });
            lock(&i.fetching).remove(&m.id);
            let error = match out {
                Ok(()) => {
                    // The first engine to arrive becomes the one in use.
                    if m.id != "ears" {
                        let have = |id: &str| i.model(id).is_ok_and(|m| m.installed(&i.engines()));
                        if let Ok(mut s) = i.store.settings() {
                            if !have(&s.engine) {
                                s.engine = m.id.clone();
                                let _ = i.store.save_settings(&s);
                            }
                        }
                    }
                    None
                }
                Err(Error::Stopped) => None,
                Err(e) => Some(e),
            };
            i.changed();
            i.tell(json!({"type": "downloaded", "id": m.id, "error": error}));
        });
        self.changed();
        Ok(())
    }

    /// Loads the chosen engine, or any installed one if the choice is gone.
    fn ready(&self, s: &Settings) -> Result<usize> {
        let dir = self.engines();
        let have: Vec<Model> = catalog::engines().into_iter().filter(|m| m.installed(&dir)).collect();
        let m = have.iter().find(|m| m.id == s.engine).or(have.first()).ok_or_else(|| Error::say("Install an engine first. It takes one download."))?;
        let reach = match (s.reach.as_str(), self.phone()) {
            ("pages", _) => 4096,
            ("book", true) => 16384,
            ("book", false) => 32768,
            _ => 8192,
        };
        self.engine.load(&m.path(&dir), reach)?;
        Ok(reach as usize)
    }

    fn installed(&self) -> bool {
        catalog::engines().iter().any(|m| m.installed(&self.engines()))
    }

    // Asking

    fn send(self: &Arc<Self>, ask: Ask, alone: bool) -> Result<Value> {
        let s = &self.store;
        let remember = ask.chips.iter().any(|c| c == "/remember");
        if ask.text.trim().is_empty() && (remember || ask.files.is_empty() && ask.chips.is_empty()) {
            return Err(Error::say(if remember { "Say what to remember." } else { "Ask something first." }));
        }
        if !remember && !self.installed() {
            return Err(Error::say("Install an engine first. It takes one download."));
        }
        let mut busy = lock(&self.busy);
        if busy.is_some() {
            return Err(Error::say("Impel is still answering. Stop it first, or wait a moment."));
        }
        let files: Vec<FileRef> =
            ask.files.iter().filter_map(|id| s.item(*id).transpose()).map(|i| i.map(|i| FileRef { id: i.id, name: i.name, kind: i.kind, size: i.size })).collect::<Result<_>>()?;
        let text = ask.text.trim();
        let named = if text.is_empty() { files.first().map_or("Untitled", |f| &f.name) } else { text };
        let thread = match ask.thread_id {
            Some(t) if s.thread_exists(t)? => t,
            _ => s.add_thread(&title(named), ask.project_id)?,
        };
        let project = s.thread_project(thread)?;
        for f in &files {
            s.place_item(f.id, thread, project)?;
        }
        let id = s.add_turn(thread, text, &files, &ask.chips)?;
        let mut turn = s.turn(id)?.ok_or_else(|| Error::say("The question was lost."))?;
        let reply = json!({"threadId": thread, "turnId": id});

        if remember {
            let own = project.map(|p| s.project(p)).transpose()?.flatten().is_some_and(|p| p.own_memory);
            s.add_memory("You", text, "Added by you", project.filter(|_| own))?;
            turn.answer = "Kept. You can change it or take it out in Memory.".into();
            turn.status = "done".into();
            s.save_turn(&turn)?;
            self.changed();
            return Ok(reply);
        }
        *busy = Some(id);
        drop(busy);
        self.stop.store(false, SeqCst);
        self.hush.store(true, SeqCst);
        self.changed();
        let i = self.clone();
        thread::spawn(move || i.work_on(Job { thread, turn, spoken: ask.spoken, alone }));
        Ok(reply)
    }

    /// Asks the same thing again, dropping the old answer and anything after it.
    fn again(self: &Arc<Self>, id: i64) -> Result<Value> {
        let s = &self.store;
        if lock(&self.busy).is_some() {
            return Err(Error::say("Impel is still answering. Stop it first, or wait a moment."));
        }
        let old = s.turn(id)?.ok_or_else(|| Error::say("That question is gone."))?;
        let thread = s.turn_thread(id)?.ok_or_else(|| Error::say("That chat is gone."))?;
        if !self.installed() {
            return Err(Error::say("Install an engine first. It takes one download."));
        }
        s.drop_turns_from(thread, id)?;
        self.send(Ask { thread_id: Some(thread), text: old.ask, files: old.files.iter().map(|f| f.id).collect(), chips: old.chips, ..Default::default() }, false)
    }

    fn work_on(self: Arc<Self>, job: Job) {
        let work = lock(&self.work);
        self.hush.store(false, SeqCst);
        let Job { thread, mut turn, spoken, alone } = job;
        let began = Instant::now();
        let out = self.write(thread, &mut turn, spoken, alone);
        turn.trace.ms = began.elapsed().as_millis() as u64;
        turn.status = match &out {
            Ok(()) if self.stop.load(SeqCst) => "stopped",
            Ok(()) => "done",
            Err(_) => "failed",
        }
        .into();
        if let Err(e) = out {
            turn.trace.notes.push(e.to_string());
        }
        let _ = self.store.save_turn(&turn);
        if turn.status == "done" {
            self.keep_drawings(thread, &turn);
        }
        lock(&self.busy).take();
        self.changed();
        self.tell(json!({"type": "done", "threadId": thread, "turnId": turn.id, "alone": alone}));

        let s = self.store.settings().unwrap_or_default();
        if turn.status == "done" && !alone && s.learn && memory::may_teach(&turn.ask) {
            if let Ok(Some(l)) = self.learn(thread, &turn.ask) {
                turn.trace.learned = Some(l);
                let _ = self.store.save_turn(&turn);
                self.changed();
                self.tell(json!({"type": "learned", "threadId": thread, "turnId": turn.id}));
            }
        }
        if !s.keep_warm {
            self.engine.unload();
        }
        drop(work);
    }

    fn write(self: &Arc<Self>, thread: i64, turn: &mut Turn, spoken: bool, alone: bool) -> Result<()> {
        let mut b = self.brief(thread, turn, spoken)?;
        let id = turn.id;
        let mut said = String::new();
        for round in 0.. {
            let piece = Arc::new(Mutex::new(String::new()));
            let (me, into, tools) = (self.clone(), piece.clone(), !b.offers.is_empty());
            let on = move |t: &str| {
                if me.stop.load(SeqCst) {
                    return false;
                }
                if t.is_empty() {
                    return true;
                }
                let mut p = lock(&into);
                p.push_str(t);
                me.tell(json!({"type": "token", "turnId": id, "text": t}));
                !(tools && tools::find(&p).is_some())
            };
            self.engine.generate(&b.prompt, b.options, Box::new(on))?;
            let wrote = std::mem::take(&mut *lock(&piece));
            let Some((before, call)) = tools::find(&wrote).filter(|_| !b.offers.is_empty() && round < 4) else {
                said.push_str(tools::tidy(&wrote));
                break;
            };
            said.push_str(before);
            self.tell(json!({"type": "answer", "turnId": id, "text": said}));
            if self.stop.load(SeqCst) {
                break;
            }
            let result = call.and_then(|c| self.use_tool(&b.offers, &c, turn, alone));
            let result = result.unwrap_or_else(|e| format!("It did not work: {e}"));
            if self.stop.load(SeqCst) {
                break;
            }
            b.prompt.push_str(&prompt::plain(&wrote));
            b.prompt.push_str("<|im_end|>\n");
            prompt::say(&mut b.prompt, Role::User, &format!("Result of the tool:\n{result}\n\nNow answer me."));
            prompt::answer(&mut b.prompt);
            if !said.is_empty() {
                said.push_str("\n\n");
                self.tell(json!({"type": "answer", "turnId": id, "text": said}));
            }
        }
        turn.answer = said.trim().to_string();
        if turn.answer.is_empty() && !self.stop.load(SeqCst) {
            return Err(Error::say("The engine had nothing to say. Try asking in another way."));
        }
        Ok(())
    }

    /// Gathers what the engine should read, and makes it fit.
    fn brief(&self, thread: i64, turn: &mut Turn, spoken: bool) -> Result<Brief> {
        let s = &self.store;
        let set = s.settings()?;
        let project = s.thread_project(thread)?.map(|p| s.project(p)).transpose()?.flatten();
        let reach = self.ready(&set)?;
        let count = |t: &str| self.engine.count(t);
        turn.trace = Trace::default();

        let mut offers = Vec::new();
        let mut skills = Vec::new();
        for e in s.extensions()?.into_iter().filter(|e| e.enabled) {
            let called = turn.chips.contains(&format!("@{}", e.name));
            match e.kind.as_str() {
                "skill" if called => {
                    turn.trace.tools.push(e.name.clone());
                    skills.push(e.body);
                }
                "plugin" => {
                    // Anything that goes online is only on the table when the person put it there.
                    offers.extend(tools::of_plugin(&e).filter(|o| called || !o.net && !spoken));
                }
                "mcp" if called => match self.offers_of(&e) {
                    Ok(o) => offers.extend(o),
                    Err(err) => turn.trace.notes.push(format!("{} could not be reached. {err}", e.name)),
                },
                _ => {}
            }
        }

        let system = prompt::system(&set, project.as_ref(), &self.config.device, spoken) + &tools::describe(&offers);
        let spare = reach / 3;
        let max = if spoken { 160 } else { [700, 1200, 2000][(set.length as usize / 34).min(2)] };
        let max = max.min(spare);

        let mut top = format!("It is {}.\n", chrono::Local::now().format("%A %-d %B %Y, %H:%M"));
        let all = s.memories()?;
        let found = memory::recall(&all, &turn.ask, project.as_ref().map(|p| p.id), project.as_ref().is_some_and(|p| p.own_memory));
        if !found.is_empty() {
            top.push_str("\nWhat you know about me, to use only if it helps:\n");
            for m in found {
                top.push_str(&format!("- {}\n", m.text));
                turn.trace.memories.push(m.text.clone());
                s.used_memory(m.id)?;
            }
        }
        for sk in skills {
            top.push_str(&format!("\n{sk}\n"));
        }
        for c in turn.chips.iter().filter_map(|c| c.strip_prefix('/')).filter_map(prompt::command) {
            top.push_str(&format!("\n{c}\n"));
        }

        let ask = if turn.ask.is_empty() { "Take a look at this." } else { &turn.ask };
        let fixed = count(&system)? + count(&top)? + count(ask)? + max + 96;
        let mut room = reach.checked_sub(fixed).ok_or_else(|| Error::say("That is more than this engine can read at once. Shorten it, or choose a longer reach in Customise."))?;

        // Files share the room, smallest first, so that a short one is never cut to make way for a long one.
        let mut parts: Vec<(usize, String)> = Vec::new();
        let mut readable = Vec::new();
        for (n, f) in turn.files.iter().enumerate() {
            let text = s.item_text(f.id)?;
            if text.trim().is_empty() {
                let why = if f.kind == "pic" { "is a picture, and this engine cannot see pictures yet" } else { "has no words that can be read" };
                turn.trace.notes.push(format!("{} {why}.", f.name));
                parts.push((n, format!("\n(The file “{}” {why}. Tell me so.)\n", f.name)));
            } else {
                readable.push((count(&text)?, n, &f.name, text));
            }
        }
        readable.sort_by_key(|r| r.0);
        let mut left = readable.len();
        for (tokens, n, name, text) in &readable {
            let (kept, share) = prompt::fit(text, *tokens, room / left);
            left -= 1;
            room = room.saturating_sub((*tokens as f32 * share) as usize + 24);
            turn.trace.sources.push(name.to_string());
            let mut more = "";
            if share < 1. {
                turn.trace.notes.push(format!("Only the first {}% of {name} fits. Choose a longer reach in Customise to read more.", ((share * 100.) as u32).max(1)));
                more = " (the end is missing)";
            }
            parts.push((*n, format!("\nThe file “{name}”{more}:\n\"\"\"\n{}\n\"\"\"\n", kept.trim())));
        }
        parts.sort_by_key(|p| p.0);
        for (_, p) in parts {
            top.push_str(&p);
        }
        turn.context = format!("{top}\n{ask}");

        // As much of the chat as still fits, newest first.
        let past = s.turns(thread)?;
        let past: Vec<&Turn> = past.iter().filter(|t| t.id < turn.id && !t.answer.is_empty()).collect();
        let mut keep = Vec::new();
        for t in past.iter().rev() {
            let mut one = String::new();
            prompt::past(&mut one, t);
            let n = count(&one)? + 16;
            if n > room {
                turn.trace.notes.push("The start of this chat no longer fits, so it was left out.".into());
                break;
            }
            room -= n;
            keep.push(one);
        }

        let mut out = String::new();
        prompt::say(&mut out, Role::System, &system);
        keep.iter().rev().for_each(|t| out.push_str(t));
        prompt::say(&mut out, Role::User, &turn.context);
        prompt::answer(&mut out);
        Ok(Brief { prompt: out, offers, options: Options { max_tokens: max, temperature: 0.6 } })
    }

    fn use_tool(&self, offers: &[Offer], c: &tools::Call, turn: &mut Turn, alone: bool) -> Result<String> {
        let o = offers.iter().find(|o| o.name == c.tool).ok_or_else(|| Error::say(format!("There is no tool called {}.", c.tool)))?;
        let s = &self.store;
        let word = |k: &str| c.args[k].as_str().unwrap_or_default().trim().to_string();
        let (title, detail) = match o.name.as_str() {
            "read_page" => ("Open this page?".into(), word("url")),
            "schedule_task" => ("Add this to your schedule?".into(), format!("{}\n{} at {}", word("ask"), c.args["days"].to_string().replace(['[', ']', '"'], "").replace(',', ", "), word("time"))),
            _ => (format!("Let {} use {}?", o.from.name, o.name.rsplit('.').next().unwrap_or_default()), serde_json::to_string_pretty(&c.args)?),
        };
        if o.ask {
            if alone {
                turn.trace.notes.push(format!("{} needs your yes, so this ran without it.", o.from.name));
                return Err(Error::say("the person is not here to allow it"));
            }
            if !self.allowed(turn.id, &title, &detail, o.net)? {
                return Err(Error::say("the person said no"));
            }
        }
        if !turn.trace.tools.contains(&o.from.name) {
            turn.trace.tools.push(o.from.name.clone());
        }
        self.tell(json!({"type": "using", "turnId": turn.id, "name": o.from.name}));
        match o.name.as_str() {
            "calculate" => tools::calculate(&word("expression")).map(|v| ((v * 1e10).round() / 1e10).to_string()),
            "vault_search" => {
                let hits = tools::search(&s.item_texts()?, &word("query"));
                for (n, _) in &hits {
                    if !turn.trace.sources.contains(n) {
                        turn.trace.sources.push(n.clone());
                    }
                }
                Ok(if hits.is_empty() { "Nothing in the Vault matches.".into() } else { hits.iter().map(|(n, p)| format!("From “{n}”:\n{p}")).collect::<Vec<_>>().join("\n\n") })
            }
            "schedule_task" => {
                let (days, time, ask) = (tools::days(&c.args["days"]), word("time"), word("ask"));
                if ask.is_empty() || !schedule::valid(days, &time) {
                    return Err(Error::say("days, time (24-hour HH:MM) and ask are all needed"));
                }
                let name = word("name");
                s.add_task(&self::title(if name.is_empty() { &ask } else { &name }), &ask, days, &time)?;
                self.changed();
                Ok("Added to the schedule.".into())
            }
            "read_page" => {
                let url = word("url");
                turn.trace.sources.push(url.clone());
                tools::read_page(&url)
            }
            _ => {
                let mut servers = lock(&self.servers);
                let tool = o.name.split_once('.').map_or(o.name.as_str(), |(_, t)| t);
                let client = servers.get_mut(&o.from.id).ok_or_else(|| Error::say("the server is no longer connected"))?;
                let out = client.call(tool, &c.args)?;
                Ok(out.chars().take(12_000).collect())
            }
        }
    }

    /// Puts a question to the person and waits. Stopping the answer counts as a no.
    fn allowed(&self, turn: i64, title: &str, detail: &str, net: bool) -> Result<bool> {
        let id = self.questions.fetch_add(1, SeqCst) + 1;
        let (tx, rx) = channel();
        *lock(&self.question) = Some((id, tx));
        self.tell(json!({"type": "approve", "id": id, "turnId": turn, "title": title, "detail": detail, "net": net}));
        let yes = loop {
            match rx.recv_timeout(Duration::from_millis(200)) {
                Ok(v) => break v,
                Err(RecvTimeoutError::Timeout) if !self.stop.load(SeqCst) => {}
                Err(_) => break false,
            }
        };
        lock(&self.question).take();
        self.tell(json!({"type": "approved", "id": id}));
        Ok(yes)
    }

    // After an answer

    fn keep_drawings(&self, thread: i64, turn: &Turn) {
        let project = self.store.thread_project(thread).ok().flatten();
        for (n, block) in turn.answer.split("```svg").skip(1).enumerate() {
            let Some(svg) = block.split("```").next().and_then(vault::tame_svg) else { continue };
            let name = format!("{}{}.svg", title(&turn.ask).trim_end_matches('…'), if n > 0 { format!(" {}", n + 1) } else { String::new() });
            let file = vault::file_name("a.svg");
            if fs::write(self.config.dir.join("vault").join(&file), &svg).is_ok() {
                let _ = self.store.add_item(&NewItem {
                    name: &name,
                    kind: "pic",
                    mime: "image/svg+xml",
                    size: svg.len() as i64,
                    file: &file,
                    made_by: "impel",
                    thread_id: Some(thread),
                    project_id: project,
                    text: "",
                });
            }
        }
    }

    fn learn(self: &Arc<Self>, thread: i64, ask: &str) -> Result<Option<Learned>> {
        let mut p = String::new();
        prompt::say(&mut p, Role::System, memory::TEACH);
        prompt::say(&mut p, Role::User, &ask.chars().take(1200).collect::<String>());
        prompt::answer(&mut p);
        let out = Arc::new(Mutex::new(String::new()));
        let (me, into) = (self.clone(), out.clone());
        let on = move |t: &str| {
            lock(&into).push_str(t);
            !me.hush.load(SeqCst)
        };
        self.engine.generate(&p, Options { max_tokens: 48, temperature: 0. }, Box::new(on))?;
        if self.hush.load(SeqCst) {
            return Ok(None);
        }
        let reply = std::mem::take(&mut *lock(&out));
        let Some((group, fact)) = memory::taught(&reply) else { return Ok(None) };
        let s = &self.store;
        let project = s.thread_project(thread)?.map(|p| s.project(p)).transpose()?.flatten().filter(|p| p.own_memory);
        if memory::known(&s.memories()?, &fact) {
            return Ok(None);
        }
        let from = s.threads()?.into_iter().find(|t| t.id == thread).map(|t| t.title).unwrap_or_default();
        let id = s.add_memory(group, &fact, &from, project.map(|p| p.id))?;
        Ok(Some(Learned { id, text: fact }))
    }

    // Schedule

    fn owed(self: &Arc<Self>) {
        if lock(&self.busy).is_some() || !self.installed() {
            return;
        }
        let Ok(tasks) = self.store.tasks() else { return };
        if let Some(t) = tasks.iter().find(|t| t.enabled && schedule::due_now(t.days, &t.time, t.since)) {
            let _ = self.run_task(t.id);
        }
    }

    fn run_task(self: &Arc<Self>, id: i64) -> Result<i64> {
        let s = &self.store;
        let t = s.task(id)?.ok_or_else(|| Error::say("That task is gone."))?;
        let thread = match t.thread_id {
            Some(x) => x,
            None => s.add_thread(&t.name, None)?,
        };
        self.send(Ask { thread_id: Some(thread), text: t.ask, ..Default::default() }, true)?;
        s.ran_task(id, thread)?;
        Ok(thread)
    }

    // Extensions

    fn add_extension(&self, kind: &str, name: &str, body: &str) -> Result<i64> {
        if name.is_empty() || body.is_empty() {
            return Err(Error::say("Give it a name and say what it does."));
        }
        let about = match kind {
            "skill" => title(body),
            "mcp" => {
                tools::check_address(body, self.phone())?;
                body.to_string()
            }
            _ => return Err(Error::say("Only skills and MCP servers can be added.")),
        };
        // Names appear after an @, so each must be the only one of its kind.
        if self.store.extensions()?.iter().any(|e| e.name.eq_ignore_ascii_case(name)) {
            return Err(Error::say("Something here already has that name."));
        }
        let e = Extension { id: 0, kind: kind.into(), key: format!("own:{}", name.to_lowercase()), name: name.into(), about, body: body.into(), enabled: true, builtin: false };
        self.store.put_extension(&e)
    }

    fn server_tools(&self, id: i64) -> Result<Vec<String>> {
        let e = self.store.extension(id)?.filter(|e| e.kind == "mcp").ok_or_else(|| Error::say("That server is gone."))?;
        Ok(self.offers_of(&e)?.iter().filter_map(|o| Some(o.name.split_once('.')?.1.to_string())).collect())
    }

    /// Connects to an MCP server if needed and lists what it can do. All of it needs a yes, every time.
    fn offers_of(&self, e: &Extension) -> Result<Vec<Offer>> {
        let mut servers = lock(&self.servers);
        // A server that went away since last time gets one fresh start.
        if let Some(Err(_)) = servers.get_mut(&e.id).map(|c| c.tools()) {
            servers.remove(&e.id);
        }
        if !servers.contains_key(&e.id) {
            servers.insert(e.id, mcp::Client::connect(&e.body)?);
        }
        let tools = servers.get_mut(&e.id).map(|c| c.tools()).transpose()?.unwrap_or_default();
        let net = e.body.starts_with("https://");
        Ok(tools.into_iter().take(24).map(|t| Offer { name: format!("{}.{}", e.name.to_lowercase().replace([' ', '.'], "_"), t.name), about: t.about, input: t.input["properties"].clone(), from: e.clone(), ask: true, net }).collect())
    }

    // Vault and voice

    /// Takes a file in pieces, because a phone's web view cannot hand over a large one whole.
    fn upload(&self, a: &Value) -> Result<Option<Value>> {
        let key: String = arg(a, "id")?;
        let data = BASE64_STANDARD.decode(arg::<String>(a, "data")?).map_err(|_| Error::say("The file arrived damaged."))?;
        let mut up = lock(&self.uploads);
        if arg::<u32>(a, "part")? == 0 {
            let path = self.config.dir.join("tmp").join(vault::file_name(""));
            let file = fs::File::create(&path)?;
            up.insert(key.clone(), (path, file, 0));
        }
        let (path, file, size) = up.get_mut(&key).ok_or_else(|| Error::say("The file arrived out of order."))?;
        *size += data.len() as u64;
        if *size > MOST_UPLOAD {
            let _ = fs::remove_file(path);
            up.remove(&key);
            return Err(Error::say("That file is over 200 MB, which is more than the Vault takes."));
        }
        file.write_all(&data)?;
        if !arg::<bool>(a, "last")? {
            return Ok(None);
        }
        let Some((path, file, size)) = up.remove(&key) else { return Ok(None) };
        drop((file, up));
        let name: String = arg(a, "name")?;
        let mime: String = arg(a, "mime")?;
        let file = vault::file_name(&name);
        let home = self.config.dir.join("vault").join(&file);
        fs::rename(path, &home)?;
        let text = vault::text(&home, &name);
        let id = self.store.add_item(&NewItem {
            name: &name,
            kind: vault::kind(&name, &mime),
            mime: &mime,
            size: size as i64,
            file: &file,
            made_by: "you",
            thread_id: None,
            project_id: arg(a, "projectId")?,
            text: &text,
        })?;
        Ok(Some(json!(self.store.item(id)?)))
    }

    fn hear(&self, pcm: &[f32]) -> Result<String> {
        let dir = self.engines();
        if !catalog::ears().installed(&dir) {
            return Err(Error::say("Install Hearing first. It takes one download."));
        }
        let mut ears = lock(&self.ears);
        if ears.is_none() {
            *ears = Some(Ears::load(&dir)?);
        }
        ears.as_mut().map_or(Ok(String::new()), |e| e.hear(pcm))
    }
}
