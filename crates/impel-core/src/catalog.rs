//! The engines Beats can install, and the one download each of them needs.

use crate::{Error, Result};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

/// One file on the internet, pinned to its exact contents.
#[derive(Debug, Clone)]
pub struct Asset {
    pub file: String,
    pub url: String,
    pub bytes: u64,
    /// Every file large enough to matter is checked against this.
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: String,
    pub name: String,
    pub about: String,
    /// What is underneath, for people who want to know.
    pub base: String,
    pub bytes: u64,
    /// Blades on the impeller.
    pub blades: u32,
    /// Memory the device needs before this is comfortable, in GB.
    pub needs: u32,
    #[serde(skip)]
    pub assets: Vec<Asset>,
}

const HF: &str = "https://huggingface.co";

fn qwen(id: &str, name: &str, about: &str, size: &str, blades: u32, needs: u32, bytes: u64, sha: &str) -> Model {
    let file = format!("Qwen3.5-{size}-Q4_K_M.gguf");
    Model {
        id: id.into(),
        name: name.into(),
        about: about.into(),
        base: format!("Qwen 3.5 {size}, Apache 2.0"),
        bytes,
        blades,
        needs,
        assets: vec![Asset { url: format!("{HF}/unsloth/Qwen3.5-{size}-GGUF/resolve/main/{file}"), file, bytes, sha256: Some(sha.into()) }],
    }
}

/// Language models, smallest first.
pub fn engines() -> Vec<Model> {
    vec![
        qwen("light", "Light", "Quick notes, most phones", "2B", 26, 4, 1_280_835_840, "aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223"),
        qwen("everyday", "Everyday", "Writing and files, recent phones", "4B", 40, 8, 2_740_937_888, "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4"),
        qwen("deep", "Deep", "Longer reasoning, computers", "9B", 62, 16, 5_680_522_464, "03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8"),
    ]
}

/// The speech model the live agent listens with.
pub fn ears() -> Model {
    let at = |file: &str| format!("{HF}/openai/whisper-base/resolve/main/{file}");
    Model {
        id: "ears".into(),
        name: "Hearing".into(),
        about: "Lets the live agent understand speech".into(),
        base: "Whisper base, Apache 2.0".into(),
        bytes: 292_886_385,
        blades: 13,
        needs: 3,
        assets: vec![
            Asset { file: "whisper-config.json".into(), url: at("config.json"), bytes: 1_983, sha256: None },
            Asset { file: "whisper-tokenizer.json".into(), url: at("tokenizer.json"), bytes: 2_480_466, sha256: None },
            Asset {
                file: "whisper.safetensors".into(),
                url: at("model.safetensors"),
                bytes: 290_403_936,
                sha256: Some("07cadb9f25677c8d50df603e66a98fbd842cce45047139baeb16e6219a1e807b".into()),
            },
        ],
    }
}

impl Model {
    pub fn installed(&self, dir: &Path) -> bool {
        self.assets.iter().all(|a| dir.join(&a.file).is_file())
    }

    pub fn path(&self, dir: &Path) -> PathBuf {
        dir.join(&self.assets[0].file)
    }

    pub fn remove(&self, dir: &Path) -> Result<()> {
        for a in &self.assets {
            for f in [dir.join(&a.file), part(dir, a)] {
                match fs::remove_file(f) {
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
                    _ => {}
                }
            }
        }
        Ok(())
    }

    /// Fetches whatever is missing. Picks up where an interrupted download left off.
    pub fn install(&self, dir: &Path, stop: &AtomicBool, mut progress: impl FnMut(u64)) -> Result<()> {
        fs::create_dir_all(dir)?;
        let mut before = 0;
        for a in &self.assets {
            if !dir.join(&a.file).is_file() {
                fetch(a, dir, stop, |got| progress(before + got))?;
            }
            before += a.bytes;
            progress(before);
        }
        Ok(())
    }
}

fn part(dir: &Path, a: &Asset) -> PathBuf {
    dir.join(format!("{}.part", a.file))
}

fn fetch(a: &Asset, dir: &Path, stop: &AtomicBool, mut progress: impl FnMut(u64)) -> Result<()> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .build()
        .into();
    let tmp = part(dir, a);
    let mut tries = 0;
    loop {
        let have = fs::metadata(&tmp).map(|m| m.len()).unwrap_or(0);
        if have < a.bytes || a.sha256.is_none() {
            match pull(&agent, a, &tmp, have, stop, &mut progress) {
                Ok(()) => {}
                Err(Error::Stopped) => return Err(Error::Stopped),
                // A phone changes networks in the middle of a long download. Try again from where it got to.
                Err(e @ (Error::Io(_) | Error::Net(_))) => {
                    let grew = fs::metadata(&tmp).map(|m| m.len()).unwrap_or(0) > have;
                    tries = if grew { 0 } else { tries + 1 };
                    if tries >= 4 || is_full(&e) {
                        return Err(e);
                    }
                    std::thread::sleep(Duration::from_millis(400 << tries));
                    continue;
                }
                Err(e) => return Err(e),
            }
        }
        if let Some(want) = &a.sha256 {
            if &digest(&tmp, stop)? != want {
                fs::remove_file(&tmp)?;
                return Err(Error::say("The download arrived damaged and was thrown away. Try installing it again."));
            }
        }
        fs::rename(&tmp, dir.join(&a.file))?;
        return Ok(());
    }
}

fn is_full(e: &Error) -> bool {
    matches!(e, Error::Io(e) if e.kind() == std::io::ErrorKind::StorageFull)
}

fn pull(agent: &ureq::Agent, a: &Asset, tmp: &Path, have: u64, stop: &AtomicBool, progress: &mut impl FnMut(u64)) -> Result<()> {
    let mut req = agent.get(&a.url);
    if have > 0 {
        req = req.header("Range", format!("bytes={have}-"));
    }
    let res = req.call()?;
    // A server may ignore the range and send the whole file; then start the file over.
    let resume = res.status() == 206;
    let mut out = fs::OpenOptions::new().create(true).write(true).append(resume).truncate(!resume).open(tmp)?;
    let mut got = if resume { have } else { 0 };
    let mut body = res.into_body().into_reader();
    let mut buf = vec![0; 1 << 17];
    let mut told = Instant::now();
    loop {
        if stop.load(Ordering::Relaxed) {
            return Err(Error::Stopped);
        }
        let n = body.read(&mut buf)?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n])?;
        got += n as u64;
        if got > a.bytes && a.sha256.is_some() {
            return Err(Error::say("The download is larger than it should be, so Beats stopped it."));
        }
        if told.elapsed() > Duration::from_millis(120) {
            told = Instant::now();
            progress(got);
        }
    }
    out.sync_all()?;
    if got < a.bytes && a.sha256.is_some() {
        return Err(std::io::Error::from(std::io::ErrorKind::UnexpectedEof).into());
    }
    Ok(())
}

fn digest(path: &Path, stop: &AtomicBool) -> Result<String> {
    let mut f = fs::File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = vec![0; 1 << 20];
    loop {
        if stop.load(Ordering::Relaxed) {
            return Err(Error::Stopped);
        }
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::BufRead, net::TcpListener, thread};

    /// Serves `body`, hanging up after `cut` bytes on the first request.
    fn server(body: Vec<u8>, cut: usize) -> String {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/m", l.local_addr().unwrap());
        thread::spawn(move || {
            for (i, s) in l.incoming().enumerate() {
                let mut s = s.unwrap();
                let mut from = 0;
                for line in std::io::BufReader::new(s.try_clone().unwrap()).lines() {
                    let line = line.unwrap().to_lowercase();
                    if let Some(r) = line.strip_prefix("range: bytes=") {
                        from = r.trim_end_matches('-').parse().unwrap();
                    }
                    if line.is_empty() {
                        break;
                    }
                }
                let rest = &body[from..];
                let code = if from > 0 { "206 Partial Content" } else { "200 OK" };
                write!(s, "HTTP/1.1 {code}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", rest.len()).unwrap();
                let end = if i == 0 { cut.min(rest.len()) } else { rest.len() };
                s.write_all(&rest[..end]).unwrap();
            }
        });
        url
    }

    fn model(url: String, body: &[u8], sha: String) -> Model {
        let mut m = engines().remove(0);
        m.assets = vec![Asset { file: "m.gguf".into(), url, bytes: body.len() as u64, sha256: Some(sha) }];
        m
    }

    #[test]
    fn a_dropped_download_resumes_and_is_verified() {
        let body: Vec<u8> = (0..700_000u32).map(|i| (i % 251) as u8).collect();
        let sha: String = Sha256::digest(&body).iter().map(|b| format!("{b:02x}")).collect();
        let dir = tempfile::tempdir().unwrap();
        let m = model(server(body.clone(), 300_000), &body, sha);
        let mut last = 0;
        m.install(dir.path(), &AtomicBool::new(false), |n| last = n).unwrap();
        assert!(m.installed(dir.path()));
        assert_eq!(last, 700_000);
        assert_eq!(fs::read(m.path(dir.path())).unwrap(), body);
    }

    #[test]
    fn a_damaged_download_is_refused() {
        let body = vec![7; 5_000];
        let dir = tempfile::tempdir().unwrap();
        let m = model(server(body.clone(), usize::MAX), &body, "00".repeat(32));
        let e = m.install(dir.path(), &AtomicBool::new(false), |_| {}).unwrap_err();
        assert!(e.to_string().contains("damaged"));
        assert!(!m.installed(dir.path()) && fs::read_dir(dir.path()).unwrap().next().is_none());
    }
}
