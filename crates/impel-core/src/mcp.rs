//! A small Model Context Protocol client: enough to list a server's tools and call them.

use crate::{Error, Result};
use serde_json::{json, Value};
use std::time::Duration;

const VERSION: &str = "2025-06-18";
const PATIENCE: Duration = Duration::from_secs(30);

pub struct Tool {
    pub name: String,
    pub about: String,
    pub input: Value,
}

pub struct Client {
    wire: Wire,
    next: i64,
}

enum Wire {
    Http { agent: ureq::Agent, url: String, session: Option<String> },
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    Stdio(stdio::Pipe),
}

impl Client {
    /// `address` is an https URL or, on a computer, a command to start.
    pub fn connect(address: &str) -> Result<Self> {
        let wire = if address.starts_with("http://") || address.starts_with("https://") {
            check_url(address)?;
            let agent = ureq::Agent::config_builder().timeout_global(Some(PATIENCE)).build().into();
            Wire::Http { agent, url: address.into(), session: None }
        } else {
            #[cfg(any(target_os = "ios", target_os = "android"))]
            return Err(Error::say("A phone can only reach MCP servers that have an https address."));
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            Wire::Stdio(stdio::Pipe::start(address)?)
        };
        let mut c = Self { wire, next: 0 };
        c.ask("initialize", json!({"protocolVersion": VERSION, "capabilities": {}, "clientInfo": {"name": "impel", "version": env!("CARGO_PKG_VERSION")}}))?;
        c.send(json!({"jsonrpc": "2.0", "method": "notifications/initialized"}), None)?;
        Ok(c)
    }

    pub fn tools(&mut self) -> Result<Vec<Tool>> {
        let mut out = Vec::new();
        let mut cursor = Value::Null;
        for _ in 0..20 {
            let page = self.ask("tools/list", if cursor.is_null() { json!({}) } else { json!({"cursor": cursor}) })?;
            for t in page["tools"].as_array().into_iter().flatten() {
                let text = |k: &str| t[k].as_str().unwrap_or_default().to_string();
                out.push(Tool { name: text("name"), about: text("description"), input: t["inputSchema"].clone() });
            }
            cursor = page["nextCursor"].clone();
            if cursor.is_null() {
                break;
            }
        }
        Ok(out)
    }

    pub fn call(&mut self, tool: &str, args: &Value) -> Result<String> {
        let r = self.ask("tools/call", json!({"name": tool, "arguments": args}))?;
        let text: Vec<&str> = r["content"].as_array().into_iter().flatten().filter_map(|c| c["text"].as_str()).collect();
        let text = if text.is_empty() { r["structuredContent"].to_string() } else { text.join("\n") };
        if r["isError"] == true {
            return Err(Error::say(format!("The tool reported a problem: {text}")));
        }
        Ok(text)
    }

    fn ask(&mut self, method: &str, params: Value) -> Result<Value> {
        self.next += 1;
        let id = self.next;
        let mut r = self.send(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}), Some(id))?;
        if let Some(e) = r["error"]["message"].as_str() {
            return Err(Error::say(format!("The server refused: {e}")));
        }
        Ok(r["result"].take())
    }

    fn send(&mut self, msg: Value, want: Option<i64>) -> Result<Value> {
        match &mut self.wire {
            Wire::Http { agent, url, session } => {
                let mut req = agent
                    .post(url.as_str())
                    .header("Accept", "application/json, text/event-stream")
                    .header("Content-Type", "application/json")
                    .header("MCP-Protocol-Version", VERSION);
                if let Some(s) = session {
                    req = req.header("Mcp-Session-Id", s.as_str());
                }
                let mut res = req.send(msg.to_string())?;
                if let Some(s) = res.headers().get("mcp-session-id").and_then(|v| v.to_str().ok()) {
                    *session = Some(s.into());
                }
                let events = res.headers().get("content-type").and_then(|v| v.to_str().ok()).is_some_and(|t| t.starts_with("text/event-stream"));
                let Some(want) = want else { return Ok(Value::Null) };
                let body = res.body_mut().with_config().limit(4 << 20).read_to_string()?;
                if events {
                    find(body.split("\n\n").map(|e| e.lines().filter_map(|l| l.strip_prefix("data:")).map(str::trim_start).collect::<Vec<_>>().join("\n")), want)
                } else {
                    find([body].into_iter(), want)
                }
            }
            #[cfg(not(any(target_os = "ios", target_os = "android")))]
            Wire::Stdio(p) => {
                p.write(&msg)?;
                match want {
                    Some(id) => p.read(id),
                    None => Ok(Value::Null),
                }
            }
        }
    }
}

fn find(messages: impl Iterator<Item = String>, id: i64) -> Result<Value> {
    messages.filter_map(|m| serde_json::from_str::<Value>(&m).ok()).find(|m| m["id"] == id).ok_or_else(|| Error::say("The server answered with something that is not MCP."))
}

/// Plain http is allowed only to this device itself.
pub fn check_url(url: &str) -> Result<()> {
    let here = ["http://localhost", "http://127.0.0.1", "http://[::1]"].iter().any(|h| url.strip_prefix(h).is_some_and(|r| r.is_empty() || r.starts_with([':', '/'])));
    if url.starts_with("https://") || here {
        Ok(())
    } else {
        Err(Error::say("Only https addresses are allowed, so that nothing travels unprotected."))
    }
}

#[cfg(not(any(target_os = "ios", target_os = "android")))]
mod stdio {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        process::{Child, ChildStdin, Command, Stdio},
        sync::mpsc::{channel, Receiver},
        time::Instant,
    };

    pub struct Pipe {
        child: Child,
        input: ChildStdin,
        lines: Receiver<Value>,
    }

    impl Pipe {
        pub fn start(command: &str) -> Result<Self> {
            let parts = split(command);
            let Some((program, args)) = parts.split_first() else { return Err(Error::say("Give a command or an https address.")) };
            // On Windows, npx and friends are scripts that only the shell can find.
            let mut cmd = if cfg!(windows) {
                let mut c = Command::new("cmd");
                c.arg("/C").arg(program);
                c
            } else {
                Command::new(program)
            };
            let mut child = cmd
                .args(args)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| Error::say(format!("“{program}” could not be started. ({e})")))?;
            let (Some(input), Some(output)) = (child.stdin.take(), child.stdout.take()) else { return Err(Error::say("The server has no way to talk.")) };
            let (tx, lines) = channel();
            std::thread::spawn(move || {
                for line in BufReader::new(output).lines().map_while(std::result::Result::ok) {
                    if let Ok(v) = serde_json::from_str(&line) {
                        if tx.send(v).is_err() {
                            break;
                        }
                    }
                }
            });
            Ok(Self { child, input, lines })
        }

        pub fn write(&mut self, msg: &Value) -> Result<()> {
            writeln!(self.input, "{msg}")?;
            Ok(self.input.flush()?)
        }

        pub fn read(&mut self, id: i64) -> Result<Value> {
            let end = Instant::now() + PATIENCE;
            loop {
                let v = self.lines.recv_timeout(end.saturating_duration_since(Instant::now())).map_err(|_| Error::say("The server did not answer."))?;
                if v["id"] == id && v["method"].is_null() {
                    return Ok(v);
                }
            }
        }
    }

    impl Drop for Pipe {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

    /// Splits a command at spaces, keeping quoted parts whole.
    pub fn split(command: &str) -> Vec<String> {
        let (mut out, mut word, mut quote, mut any) = (Vec::new(), String::new(), None, false);
        for c in command.chars() {
            match (quote, c) {
                (Some(q), c) if c == q => quote = None,
                (None, '"' | '\'') => {
                    quote = Some(c);
                    any = true;
                }
                (None, c) if c.is_whitespace() => {
                    if any || !word.is_empty() {
                        out.push(std::mem::take(&mut word));
                    }
                    any = false;
                }
                (_, c) => word.push(c),
            }
        }
        if any || !word.is_empty() {
            out.push(word);
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SERVER: &str = r#"
import sys, json
for line in sys.stdin:
    m = json.loads(line)
    if "id" not in m: continue
    r = {"initialize": {"protocolVersion": "2025-06-18", "capabilities": {}},
         "tools/list": {"tools": [{"name": "add", "description": "Adds", "inputSchema": {"type": "object"}}]}}.get(m["method"])
    if m["method"] == "tools/call":
        a = m["params"]["arguments"]
        r = {"content": [{"type": "text", "text": str(a["a"] + a["b"])}]}
        print(json.dumps({"jsonrpc": "2.0", "method": "notifications/progress"}), flush=True)
    print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": r}), flush=True)
"#;

    #[test]
    fn talks_to_a_server_over_stdio() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("my server.py");
        std::fs::write(&file, SERVER).unwrap();
        let mut c = Client::connect(&format!("python3 '{}'", file.display())).unwrap();
        assert_eq!(c.tools().unwrap()[0].name, "add");
        assert_eq!(c.call("add", &json!({"a": 2, "b": 3})).unwrap(), "5");
    }

    #[test]
    fn refuses_unprotected_addresses() {
        for bad in ["http://example.com", "http://localhost.evil.com", "http://127.0.0.1.evil.com/mcp"] {
            assert!(check_url(bad).is_err(), "{bad}");
        }
        assert!(check_url("https://example.com").is_ok() && check_url("http://localhost:3000/mcp").is_ok());
    }
}
