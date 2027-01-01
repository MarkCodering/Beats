//! The SQLite file that holds everything except the engines and the Vault's own files.

use crate::Result;
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::Mutex};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projects(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT '',
  own_memory INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS threads(
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS turns(
  id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  ask TEXT NOT NULL, files TEXT NOT NULL DEFAULT '[]', chips TEXT NOT NULL DEFAULT '[]',
  context TEXT NOT NULL DEFAULT '', answer TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
  trace TEXT NOT NULL DEFAULT '{}', created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS turns_thread ON turns(thread_id, id);
CREATE TABLE IF NOT EXISTS memories(
  id INTEGER PRIMARY KEY AUTOINCREMENT, grp TEXT NOT NULL, text TEXT NOT NULL, source TEXT NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0, project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS vault(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL, mime TEXT NOT NULL,
  size INTEGER NOT NULL, file TEXT NOT NULL, made_by TEXT NOT NULL,
  thread_id INTEGER REFERENCES threads(id) ON DELETE SET NULL,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  text TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tasks(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, ask TEXT NOT NULL, days INTEGER NOT NULL,
  time TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, since INTEGER NOT NULL,
  thread_id INTEGER REFERENCES threads(id) ON DELETE SET NULL);
CREATE TABLE IF NOT EXISTS extensions(
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  about TEXT NOT NULL, body TEXT NOT NULL, enabled INTEGER NOT NULL, builtin INTEGER NOT NULL);
";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub onboarded: bool,
    pub name: String,
    pub engine: String,
    /// How much it can read at once: `pages`, `report` or `book`.
    pub reach: String,
    /// The three manner sliders, 0 to 100.
    pub length: u8,
    pub warmth: u8,
    pub initiative: u8,
    pub instructions: String,
    pub learn: bool,
    pub keep_warm: bool,
    pub pitch: String,
    pub theme: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            onboarded: false,
            name: String::new(),
            engine: String::new(),
            reach: "report".into(),
            length: 35,
            warmth: 50,
            initiative: 40,
            instructions: String::new(),
            learn: true,
            keep_warm: true,
            pitch: "mid".into(),
            theme: "system".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: i64,
    pub name: String,
    pub instructions: String,
    pub own_memory: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub id: i64,
    pub project_id: Option<i64>,
    pub title: String,
    pub updated: i64,
    pub turns: i64,
    pub last: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRef {
    pub id: i64,
    pub name: String,
    pub kind: String,
    pub size: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Trace {
    pub ms: u64,
    pub memories: Vec<String>,
    pub sources: Vec<String>,
    pub tools: Vec<String>,
    /// Plain sentences about anything the answer could not take into account.
    pub notes: Vec<String>,
    pub learned: Option<Learned>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Learned {
    pub id: i64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub id: i64,
    pub ask: String,
    pub files: Vec<FileRef>,
    pub chips: Vec<String>,
    #[serde(skip)]
    pub context: String,
    pub answer: String,
    /// `writing`, `done`, `stopped` or `failed`.
    pub status: String,
    pub trace: Trace,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Memory {
    pub id: i64,
    pub group: String,
    pub text: String,
    pub source: String,
    pub uses: i64,
    pub project_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: i64,
    pub name: String,
    pub kind: String,
    pub mime: String,
    pub size: i64,
    pub file: String,
    pub made_by: String,
    pub thread_id: Option<i64>,
    pub project_id: Option<i64>,
    pub readable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: i64,
    pub name: String,
    pub ask: String,
    /// Bit 0 is Monday.
    pub days: u8,
    pub time: String,
    pub enabled: bool,
    #[serde(skip)]
    pub since: i64,
    pub thread_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Extension {
    pub id: i64,
    /// `skill`, `mcp` or `plugin`.
    pub kind: String,
    pub key: String,
    pub name: String,
    pub about: String,
    pub body: String,
    pub enabled: bool,
    pub builtin: bool,
}

pub struct Store(Mutex<Connection>);

pub fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

fn json<T: for<'a> Deserialize<'a> + Default>(text: String) -> T {
    serde_json::from_str(&text).unwrap_or_default()
}

const TURN: &str = "SELECT id,ask,files,chips,context,answer,status,trace FROM turns";
fn turn(r: &Row) -> rusqlite::Result<Turn> {
    Ok(Turn {
        id: r.get(0)?,
        ask: r.get(1)?,
        files: json(r.get(2)?),
        chips: json(r.get(3)?),
        context: r.get(4)?,
        answer: r.get(5)?,
        status: r.get(6)?,
        trace: json(r.get(7)?),
    })
}

const ITEM: &str = "SELECT id,name,kind,mime,size,file,made_by,thread_id,project_id,text<>'' FROM vault";
fn item(r: &Row) -> rusqlite::Result<Item> {
    Ok(Item {
        id: r.get(0)?,
        name: r.get(1)?,
        kind: r.get(2)?,
        mime: r.get(3)?,
        size: r.get(4)?,
        file: r.get(5)?,
        made_by: r.get(6)?,
        thread_id: r.get(7)?,
        project_id: r.get(8)?,
        readable: r.get(9)?,
    })
}

const TASK: &str = "SELECT id,name,ask,days,time,enabled,since,thread_id FROM tasks";
fn task(r: &Row) -> rusqlite::Result<Task> {
    Ok(Task {
        id: r.get(0)?,
        name: r.get(1)?,
        ask: r.get(2)?,
        days: r.get(3)?,
        time: r.get(4)?,
        enabled: r.get(5)?,
        since: r.get(6)?,
        thread_id: r.get(7)?,
    })
}

const EXT: &str = "SELECT id,kind,key,name,about,body,enabled,builtin FROM extensions";
fn extension(r: &Row) -> rusqlite::Result<Extension> {
    Ok(Extension {
        id: r.get(0)?,
        kind: r.get(1)?,
        key: r.get(2)?,
        name: r.get(3)?,
        about: r.get(4)?,
        body: r.get(5)?,
        enabled: r.get(6)?,
        builtin: r.get(7)?,
    })
}

const MEMORY: &str = "SELECT id,grp,text,source,uses,project_id FROM memories";
fn memory(r: &Row) -> rusqlite::Result<Memory> {
    Ok(Memory {
        id: r.get(0)?,
        group: r.get(1)?,
        text: r.get(2)?,
        source: r.get(3)?,
        uses: r.get(4)?,
        project_id: r.get(5)?,
    })
}

const PROJECT: &str = "SELECT id,name,instructions,own_memory FROM projects";
fn project(r: &Row) -> rusqlite::Result<Project> {
    Ok(Project { id: r.get(0)?, name: r.get(1)?, instructions: r.get(2)?, own_memory: r.get(3)? })
}

pub struct NewItem<'a> {
    pub name: &'a str,
    pub kind: &'a str,
    pub mime: &'a str,
    pub size: i64,
    pub file: &'a str,
    pub made_by: &'a str,
    pub thread_id: Option<i64>,
    pub project_id: Option<i64>,
    pub text: &'a str,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let db = Connection::open(path)?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "foreign_keys", true)?;
        db.execute_batch(SCHEMA)?;
        // An answer that was being written when the app closed will never finish by itself.
        db.execute("UPDATE turns SET status='stopped' WHERE status='writing'", [])?;
        Ok(Self(Mutex::new(db)))
    }

    fn db(&self) -> std::sync::MutexGuard<'_, Connection> {
        // A panic while holding the lock leaves SQLite itself consistent, so carry on.
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn all<T>(&self, sql: &str, p: impl rusqlite::Params, f: fn(&Row) -> rusqlite::Result<T>) -> Result<Vec<T>> {
        let db = self.db();
        let mut q = db.prepare_cached(sql)?;
        let rows = q.query_map(p, f)?.collect::<Result<_, _>>()?;
        Ok(rows)
    }

    fn one<T>(&self, sql: &str, p: impl rusqlite::Params, f: fn(&Row) -> rusqlite::Result<T>) -> Result<Option<T>> {
        Ok(self.db().query_row(sql, p, f).optional()?)
    }

    fn insert(&self, sql: &str, p: impl rusqlite::Params) -> Result<i64> {
        let db = self.db();
        db.execute(sql, p)?;
        Ok(db.last_insert_rowid())
    }

    fn run(&self, sql: &str, p: impl rusqlite::Params) -> Result<()> {
        self.db().execute(sql, p)?;
        Ok(())
    }

    /// Removes everything the person ever put in. Installed engines stay.
    pub fn erase(&self) -> Result<()> {
        self.db().execute_batch(
            "DELETE FROM vault; DELETE FROM turns; DELETE FROM threads; DELETE FROM memories; DELETE FROM tasks;
             DELETE FROM projects; DELETE FROM extensions; DELETE FROM settings; VACUUM;",
        )?;
        Ok(())
    }

    // Settings
    pub fn settings(&self) -> Result<Settings> {
        let body = self.one("SELECT body FROM settings", [], |r| r.get::<_, String>(0))?;
        Ok(body.map(json).unwrap_or_default())
    }
    pub fn save_settings(&self, s: &Settings) -> Result<()> {
        self.run("INSERT OR REPLACE INTO settings(id,body) VALUES(1,?1)", [serde_json::to_string(s)?])
    }

    // Projects
    pub fn projects(&self) -> Result<Vec<Project>> {
        self.all(&format!("{PROJECT} ORDER BY id"), [], project)
    }
    pub fn project(&self, id: i64) -> Result<Option<Project>> {
        self.one(&format!("{PROJECT} WHERE id=?1"), [id], project)
    }
    pub fn add_project(&self, name: &str) -> Result<i64> {
        self.insert("INSERT INTO projects(name) VALUES(?1)", [name])
    }
    pub fn save_project(&self, id: i64, name: &str, instructions: &str, own: bool) -> Result<()> {
        self.run("UPDATE projects SET name=?2,instructions=?3,own_memory=?4 WHERE id=?1", params![id, name, instructions, own])
    }
    pub fn drop_project(&self, id: i64) -> Result<()> {
        self.run("DELETE FROM projects WHERE id=?1", [id])
    }

    // Threads and turns
    pub fn threads(&self) -> Result<Vec<Thread>> {
        self.all(
            "SELECT id,project_id,title,updated,(SELECT count(*) FROM turns WHERE thread_id=t.id),
             coalesce((SELECT ask FROM turns WHERE thread_id=t.id ORDER BY id DESC LIMIT 1),'')
             FROM threads t ORDER BY updated DESC, id DESC",
            [],
            |r| {
                Ok(Thread { id: r.get(0)?, project_id: r.get(1)?, title: r.get(2)?, updated: r.get(3)?, turns: r.get(4)?, last: r.get(5)? })
            },
        )
    }
    pub fn thread_project(&self, id: i64) -> Result<Option<i64>> {
        Ok(self.one("SELECT project_id FROM threads WHERE id=?1", [id], |r| r.get(0))?.flatten())
    }
    pub fn thread_exists(&self, id: i64) -> Result<bool> {
        Ok(self.one("SELECT 1 FROM threads WHERE id=?1", [id], |_| Ok(()))?.is_some())
    }
    pub fn add_thread(&self, title: &str, project: Option<i64>) -> Result<i64> {
        self.insert("INSERT INTO threads(title,project_id,updated) VALUES(?1,?2,?3)", params![title, project, now()])
    }
    pub fn move_thread(&self, id: i64, project: Option<i64>) -> Result<()> {
        self.run("UPDATE threads SET project_id=?2 WHERE id=?1", params![id, project])
    }
    pub fn rename_thread(&self, id: i64, title: &str) -> Result<()> {
        self.run("UPDATE threads SET title=?2 WHERE id=?1", params![id, title])
    }
    pub fn drop_thread(&self, id: i64) -> Result<()> {
        self.run("DELETE FROM threads WHERE id=?1", [id])
    }
    pub fn turns(&self, thread: i64) -> Result<Vec<Turn>> {
        self.all(&format!("{TURN} WHERE thread_id=?1 ORDER BY id"), [thread], turn)
    }
    pub fn turn(&self, id: i64) -> Result<Option<Turn>> {
        self.one(&format!("{TURN} WHERE id=?1"), [id], turn)
    }
    pub fn turn_thread(&self, id: i64) -> Result<Option<i64>> {
        self.one("SELECT thread_id FROM turns WHERE id=?1", [id], |r| r.get(0))
    }
    pub fn add_turn(&self, thread: i64, ask: &str, files: &[FileRef], chips: &[String]) -> Result<i64> {
        self.run("UPDATE threads SET updated=?2 WHERE id=?1", [thread, now()])?;
        self.insert(
            "INSERT INTO turns(thread_id,ask,files,chips,status,created) VALUES(?1,?2,?3,?4,'writing',?5)",
            params![thread, ask, serde_json::to_string(files)?, serde_json::to_string(chips)?, now()],
        )
    }
    pub fn save_turn(&self, t: &Turn) -> Result<()> {
        self.run(
            "UPDATE turns SET context=?2,answer=?3,status=?4,trace=?5 WHERE id=?1",
            params![t.id, t.context, t.answer, t.status, serde_json::to_string(&t.trace)?],
        )
    }
    /// Removes a turn and every turn after it, so that it can be asked again.
    pub fn drop_turns_from(&self, thread: i64, id: i64) -> Result<()> {
        self.run("DELETE FROM turns WHERE thread_id=?1 AND id>=?2", [thread, id])
    }

    // Memory
    pub fn memories(&self) -> Result<Vec<Memory>> {
        self.all(&format!("{MEMORY} ORDER BY id"), [], memory)
    }
    pub fn add_memory(&self, group: &str, text: &str, source: &str, project: Option<i64>) -> Result<i64> {
        self.insert("INSERT INTO memories(grp,text,source,project_id) VALUES(?1,?2,?3,?4)", params![group, text, source, project])
    }
    pub fn save_memory(&self, id: i64, text: &str) -> Result<()> {
        self.run("UPDATE memories SET text=?2 WHERE id=?1", params![id, text])
    }
    pub fn used_memory(&self, id: i64) -> Result<()> {
        self.run("UPDATE memories SET uses=uses+1 WHERE id=?1", [id])
    }
    pub fn drop_memory(&self, id: i64) -> Result<()> {
        self.run("DELETE FROM memories WHERE id=?1", [id])
    }

    // Vault
    pub fn items(&self) -> Result<Vec<Item>> {
        self.all(&format!("{ITEM} ORDER BY id DESC"), [], item)
    }
    pub fn item(&self, id: i64) -> Result<Option<Item>> {
        self.one(&format!("{ITEM} WHERE id=?1"), [id], item)
    }
    pub fn item_text(&self, id: i64) -> Result<String> {
        Ok(self.one("SELECT text FROM vault WHERE id=?1", [id], |r| r.get(0))?.unwrap_or_default())
    }
    pub fn item_texts(&self) -> Result<Vec<(String, String)>> {
        self.all("SELECT name,text FROM vault WHERE text<>'' ORDER BY id DESC", [], |r| Ok((r.get(0)?, r.get(1)?)))
    }
    pub fn add_item(&self, i: &NewItem) -> Result<i64> {
        self.insert(
            "INSERT INTO vault(name,kind,mime,size,file,made_by,thread_id,project_id,text,created) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            params![i.name, i.kind, i.mime, i.size, i.file, i.made_by, i.thread_id, i.project_id, i.text, now()],
        )
    }
    pub fn place_item(&self, id: i64, thread: i64, project: Option<i64>) -> Result<()> {
        self.run("UPDATE vault SET thread_id=coalesce(thread_id,?2),project_id=coalesce(project_id,?3) WHERE id=?1", params![id, thread, project])
    }
    pub fn drop_item(&self, id: i64) -> Result<()> {
        self.run("DELETE FROM vault WHERE id=?1", [id])
    }

    // Schedule
    pub fn tasks(&self) -> Result<Vec<Task>> {
        self.all(&format!("{TASK} ORDER BY time, id"), [], task)
    }
    pub fn task(&self, id: i64) -> Result<Option<Task>> {
        self.one(&format!("{TASK} WHERE id=?1"), [id], task)
    }
    pub fn add_task(&self, name: &str, ask: &str, days: u8, time: &str) -> Result<i64> {
        self.insert("INSERT INTO tasks(name,ask,days,time,since) VALUES(?1,?2,?3,?4,?5)", params![name, ask, days, time, now()])
    }
    pub fn enable_task(&self, id: i64, on: bool) -> Result<()> {
        // Times that passed while it was paused are not owed.
        self.run("UPDATE tasks SET enabled=?2,since=?3 WHERE id=?1", params![id, on, now()])
    }
    pub fn ran_task(&self, id: i64, thread: i64) -> Result<()> {
        self.run("UPDATE tasks SET since=?2,thread_id=?3 WHERE id=?1", [id, now(), thread])
    }
    pub fn drop_task(&self, id: i64) -> Result<()> {
        self.run("DELETE FROM tasks WHERE id=?1", [id])
    }

    // Extensions
    pub fn extensions(&self) -> Result<Vec<Extension>> {
        self.all(&format!("{EXT} ORDER BY builtin, id"), [], extension)
    }
    pub fn extension(&self, id: i64) -> Result<Option<Extension>> {
        self.one(&format!("{EXT} WHERE id=?1"), [id], extension)
    }
    /// Adds an extension, or refreshes the words of one that ships with the app.
    pub fn put_extension(&self, e: &Extension) -> Result<i64> {
        self.insert(
            "INSERT INTO extensions(kind,key,name,about,body,enabled,builtin) VALUES(?1,?2,?3,?4,?5,?6,?7)
             ON CONFLICT(key) DO UPDATE SET name=?3,about=?4,body=?5 WHERE builtin=1",
            params![e.kind, e.key, e.name, e.about, e.body, e.enabled, e.builtin],
        )
    }
    pub fn enable_extension(&self, id: i64, on: bool) -> Result<()> {
        self.run("UPDATE extensions SET enabled=?2 WHERE id=?1", params![id, on])
    }
    pub fn drop_extension(&self, id: i64) -> Result<()> {
        self.run("DELETE FROM extensions WHERE id=?1 AND builtin=0", [id])
    }
}
