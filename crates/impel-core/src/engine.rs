//! The language model. One model is in memory at a time and answers one question at a time.

use crate::Result;
use std::path::Path;

#[derive(Debug, Clone, Copy)]
pub struct Options {
    pub max_tokens: usize,
    pub temperature: f32,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Stats {
    pub prompt_tokens: usize,
    /// How many of those were still in memory from the last answer.
    pub reused: usize,
    pub tokens: usize,
}

pub trait Engine: Send + Sync {
    /// Makes `path` the model in memory. Does nothing if it already is.
    fn load(&self, path: &Path, reach: u32) -> Result<()>;
    fn unload(&self);
    /// The size of `text` in tokens.
    fn count(&self, text: &str) -> Result<usize>;
    /// Writes an answer, handing over each piece as it comes until `on` returns false.
    fn generate(&self, prompt: &str, options: Options, on: Box<dyn FnMut(&str) -> bool + Send>) -> Result<Stats>;
}

/// Joins token bytes into text without ever splitting a character in half.
#[cfg(any(feature = "llama", feature = "whisper", test))]
#[derive(Default)]
pub struct Utf8(Vec<u8>);

#[cfg(any(feature = "llama", feature = "whisper", test))]
impl Utf8 {
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.0.extend_from_slice(bytes);
        let mut out = String::new();
        loop {
            match std::str::from_utf8(&self.0) {
                Ok(s) => {
                    out.push_str(s);
                    self.0.clear();
                    return out;
                }
                Err(e) => {
                    let ok = e.valid_up_to();
                    out.push_str(&String::from_utf8_lossy(&self.0[..ok]));
                    let bad = e.error_len();
                    self.0.drain(..ok + bad.unwrap_or(0));
                    match bad {
                        Some(_) => out.push('\u{FFFD}'),
                        None => return out,
                    }
                }
            }
        }
    }
}

#[cfg(feature = "llama")]
pub use llama::Llama;

#[cfg(feature = "llama")]
mod llama {
    use super::*;
    use crate::Error;
    use llama_cpp_2::{
        context::params::LlamaContextParams,
        llama_backend::LlamaBackend,
        llama_batch::LlamaBatch,
        model::{params::LlamaModelParams, LlamaModel},
        sampling::LlamaSampler,
        token::LlamaToken,
    };
    use std::{
        num::NonZeroU32,
        path::PathBuf,
        sync::mpsc::{channel, Receiver, Sender},
        thread,
    };

    type On = Box<dyn FnMut(&str) -> bool + Send>;

    enum Job {
        Load(PathBuf, u32, Sender<Result<()>>),
        Unload,
        Count(String, Sender<Result<usize>>),
        Generate(String, Options, On, Sender<Result<Stats>>),
    }

    /// llama.cpp, on a thread of its own because its context must stay on one.
    pub struct Llama(Sender<Job>);

    impl Default for Llama {
        fn default() -> Self {
            let (tx, rx) = channel();
            thread::Builder::new().name("engine".into()).spawn(move || work(rx)).expect("a thread for the engine");
            Self(tx)
        }
    }

    fn gone<T>(_: T) -> Error {
        Error::say("The engine stopped unexpectedly. Open Beats again to restart it.")
    }

    impl Engine for Llama {
        fn load(&self, path: &Path, reach: u32) -> Result<()> {
            let (tx, rx) = channel();
            self.0.send(Job::Load(path.into(), reach, tx)).map_err(gone)?;
            rx.recv().map_err(gone)?
        }
        fn unload(&self) {
            let _ = self.0.send(Job::Unload);
        }
        fn count(&self, text: &str) -> Result<usize> {
            let (tx, rx) = channel();
            self.0.send(Job::Count(text.into(), tx)).map_err(gone)?;
            rx.recv().map_err(gone)?
        }
        fn generate(&self, prompt: &str, options: Options, on: On) -> Result<Stats> {
            let (tx, rx) = channel();
            self.0.send(Job::Generate(prompt.into(), options, on, tx)).map_err(gone)?;
            rx.recv().map_err(gone)?
        }
    }

    fn work(jobs: Receiver<Job>) {
        let backend = match LlamaBackend::init() {
            Ok(mut b) => {
                b.void_logs();
                b
            }
            Err(_) => return,
        };
        let mut next = None;
        loop {
            let (path, reach, done) = match next.take() {
                Some(l) => l,
                None => match jobs.recv() {
                    Err(_) => return,
                    Ok(Job::Load(p, r, d)) => (p, r, d),
                    Ok(Job::Unload) => continue,
                    Ok(Job::Count(_, d)) => {
                        let _ = d.send(Err(none()));
                        continue;
                    }
                    Ok(Job::Generate(.., d)) => {
                        let _ = d.send(Err(none()));
                        continue;
                    }
                },
            };
            next = match host(&backend, &path, reach, &done, &jobs) {
                Ok(n) => n,
                Err(e) => {
                    let _ = done.send(Err(e));
                    None
                }
            };
        }
    }

    fn none() -> Error {
        Error::say("No engine is installed yet.")
    }

    type Load = (PathBuf, u32, Sender<Result<()>>);

    /// Keeps one model loaded and serves it until a different one is wanted.
    fn host(backend: &LlamaBackend, path: &Path, reach: u32, ready: &Sender<Result<()>>, jobs: &Receiver<Job>) -> Result<Option<Load>> {
        let failed = |e: &dyn std::fmt::Display| Error::say(format!("The engine would not start. Close other apps, or choose a smaller engine. ({e})"));
        // The binding panics on a missing file instead of returning an error.
        if !path.is_file() {
            return Err(Error::say("The engine’s file is missing. Install it again."));
        }
        // 999 means every layer; llama.cpp ignores it where there is no usable GPU. The iOS simulator
        // claims to have one, but what it runs comes out wrong.
        let layers = if cfg!(all(target_os = "ios", target_abi = "sim")) { 0 } else { 999 };
        let params = LlamaModelParams::default().with_n_gpu_layers(layers);
        let model = LlamaModel::load_from_file(backend, path, &params).map_err(|e| failed(&e))?;
        let reach_now = reach.min(model.n_ctx_train().max(512));
        // Phones pair a few fast cores with slow ones, and waiting on a slow core costs more than it adds.
        let cores = thread::available_parallelism().map_or(4, |n| n.get());
        let threads = if cfg!(any(target_os = "android", target_os = "ios")) { (cores / 2).clamp(2, 4) } else { (cores / 2).clamp(2, 8) } as i32;
        let params = LlamaContextParams::default()
            .with_n_ctx(NonZeroU32::new(reach_now))
            .with_n_batch(BATCH as u32)
            .with_n_threads(threads)
            .with_n_threads_batch(threads);
        let mut ctx = model.new_context(backend, params).map_err(|e| failed(&e))?;
        let vocab = model.vocab();
        let mut held: Vec<LlamaToken> = Vec::new();
        let _ = ready.send(Ok(()));

        while let Ok(job) = jobs.recv() {
            match job {
                Job::Load(p, r, d) if p == path && r == reach => {
                    let _ = d.send(Ok(()));
                }
                Job::Load(p, r, d) => return Ok(Some((p, r, d))),
                Job::Unload => return Ok(None),
                Job::Count(text, d) => {
                    let _ = d.send(Ok(vocab.tokenize(text.as_bytes(), false, false).len()));
                }
                Job::Generate(prompt, o, mut on, d) => {
                    let out = (|| {
                        let tokens = vocab.tokenize(prompt.as_bytes(), true, true);
                        let room = ctx.n_ctx() as usize;
                        if tokens.is_empty() || tokens.len() + 8 > room {
                            return Err(Error::say("That is more than this engine can read at once. Attach less, or start a new chat."));
                        }
                        let same = held.iter().zip(&tokens).take_while(|(a, b)| a == b).count().min(tokens.len() - 1);
                        // Some models cannot forget only the end of what they have read. Those start again.
                        let reused = if same == held.len() || ctx.kv_cache_seq_rm(0, Some(same as u32), None).is_ok() {
                            same
                        } else {
                            ctx.clear_kv_cache();
                            0
                        };
                        held.truncate(reused);
                        let mut batch = LlamaBatch::new(BATCH, 1);
                        let broke = |e: &dyn std::fmt::Display| Error::say(format!("The engine lost its place. Try again. ({e})"));
                        for chunk in tokens[reused..].chunks(BATCH) {
                            batch.clear();
                            for &t in chunk {
                                let at = held.len();
                                batch.add(t, at as i32, &[0], at + 1 == tokens.len()).map_err(|e| broke(&e))?;
                                held.push(t);
                            }
                            if let Err(e) = ctx.decode(&mut batch) {
                                ctx.clear_kv_cache();
                                held.clear();
                                return Err(broke(&e));
                            }
                            // An empty piece asks whether to carry on through a long read.
                            if !on("") {
                                return Ok(Stats { prompt_tokens: tokens.len(), reused, tokens: 0 });
                            }
                        }
                        let mut sampler = if o.temperature <= 0. {
                            LlamaSampler::greedy()
                        } else {
                            let seed = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(1, |t| t.subsec_nanos());
                            LlamaSampler::chain_simple([
                                LlamaSampler::penalties(vocab.n_tokens(), 128, 1.05, 0., 0.),
                                LlamaSampler::top_k(40),
                                LlamaSampler::top_p(0.9, 1),
                                LlamaSampler::temp(o.temperature),
                                LlamaSampler::dist(seed),
                            ])
                        };
                        let mut text = Utf8::default();
                        let mut n = 0;
                        while n < o.max_tokens && held.len() < room {
                            // Sampling also tells the sampler which token was chosen.
                            let t = sampler.sample(&ctx, -1);
                            if vocab.is_eog(t) {
                                break;
                            }
                            n += 1;
                            let mut piece = Vec::new();
                            vocab.token_to_piece_into(t, &mut piece, false, None);
                            let piece = text.push(&piece);
                            if !piece.is_empty() && !on(&piece) {
                                break;
                            }
                            batch.clear();
                            batch.add(t, held.len() as i32, &[0], true).map_err(|e| broke(&e))?;
                            if let Err(e) = ctx.decode(&mut batch) {
                                ctx.clear_kv_cache();
                                held.clear();
                                return Err(broke(&e));
                            }
                            held.push(t);
                        }
                        Ok(Stats { prompt_tokens: tokens.len(), reused, tokens: n })
                    })();
                    let _ = d.send(out);
                }
            }
        }
        Ok(None)
    }

    const BATCH: usize = 512;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn characters_survive_being_split_across_tokens() {
        let mut u = Utf8::default();
        let bytes = "é近月點🛠".as_bytes();
        let out: String = bytes.chunks(1).map(|b| u.push(b)).collect();
        assert_eq!(out, "é近月點🛠");
        assert_eq!(Utf8::default().push(&[b'a', 0xff, b'b']), "a\u{FFFD}b");
    }
}
