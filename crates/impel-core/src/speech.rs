//! Speech to text with Whisper.

#[cfg(feature = "whisper")]
pub use whisper::Ears;

#[cfg(not(feature = "whisper"))]
pub struct Ears;
#[cfg(not(feature = "whisper"))]
impl Ears {
    pub fn load(_: &std::path::Path) -> crate::Result<Self> {
        Err(crate::Error::say("This build of Impel cannot hear."))
    }
    pub fn hear(&mut self, _: &[f32]) -> crate::Result<String> {
        Ok(String::new())
    }
}

#[cfg(feature = "whisper")]
mod whisper {
    use crate::{engine::Utf8, Error, Result};
    use candle_core::{DType, Device, IndexOp, Tensor, D};
    use candle_nn::VarBuilder;
    use candle_transformers::models::whisper::{self as w, audio, model::Whisper, Config};
    use serde_json::Value;
    use std::{collections::HashMap, fs, path::Path};

    pub struct Ears {
        model: Whisper,
        config: Config,
        filters: Vec<f32>,
        words: Vec<Vec<u8>>,
        start: u32,
        end: u32,
        transcribe: u32,
        plain: u32,
        languages: Vec<u32>,
    }

    fn broke(e: impl std::fmt::Display) -> Error {
        Error::say(format!("The voice engine could not start. Remove it in Customise and install it again. ({e})"))
    }

    impl Ears {
        pub fn load(dir: &Path) -> Result<Self> {
            let config: Config = serde_json::from_slice(&fs::read(dir.join("whisper-config.json"))?)?;
            let tokens: Value = serde_json::from_slice(&fs::read(dir.join("whisper-tokenizer.json"))?)?;
            // SAFETY: the file is Impel's own, checked when it was installed, and nothing writes to it afterwards.
            let weights = unsafe { VarBuilder::from_mmaped_safetensors(&[dir.join("whisper.safetensors")], DType::F32, &Device::Cpu) }.map_err(broke)?;
            let model = Whisper::load(&weights, config.clone()).map_err(broke)?;

            let mut ids: HashMap<String, u32> = HashMap::new();
            for t in tokens["added_tokens"].as_array().into_iter().flatten() {
                if let (Some(c), Some(i)) = (t["content"].as_str(), t["id"].as_u64()) {
                    ids.insert(c.into(), i as u32);
                }
            }
            let special = |n: &str| ids.get(n).copied().ok_or_else(|| broke(format!("no {n}")));
            let (start, end, transcribe, plain) = (special(w::SOT_TOKEN)?, special(w::EOT_TOKEN)?, special(w::TRANSCRIBE_TOKEN)?, special(w::NO_TIMESTAMPS_TOKEN)?);
            // Languages sit between the start mark and the two tasks.
            let last = transcribe.min(special(w::TRANSLATE_TOKEN)?);
            let languages = (start + 1..last).collect();
            let back = byte_map();
            let mut words = vec![Vec::new(); config.vocab_size];
            for (t, i) in tokens["model"]["vocab"].as_object().into_iter().flatten() {
                if let Some(slot) = i.as_u64().and_then(|i| words.get_mut(i as usize)) {
                    *slot = t.chars().filter_map(|c| back.get(&c).copied()).collect();
                }
            }
            let filters = mel_filters(config.num_mel_bins);
            Ok(Self { model, config, filters, words, start, end, transcribe, plain, languages })
        }

        /// Writes down up to 30 seconds of 16 kHz speech. Returns nothing if nobody spoke.
        pub fn hear(&mut self, pcm: &[f32]) -> Result<String> {
            let pcm = &pcm[..pcm.len().min(w::N_SAMPLES)];
            if pcm.len() < w::SAMPLE_RATE / 5 {
                return Ok(String::new());
            }
            self.run(pcm).map_err(|e| Error::say(format!("That could not be understood. ({e})")))
        }

        fn run(&mut self, pcm: &[f32]) -> candle_core::Result<String> {
            let dev = Device::Cpu;
            let bins = self.config.num_mel_bins;
            let mel = audio::pcm_to_mel(&self.config, pcm, &self.filters);
            let len = mel.len() / bins;
            // Whisper always expects 30 seconds. Giving it only a little more than was said costs almost
            // nothing in accuracy and saves a phone most of the work.
            let frames = (pcm.len() / w::HOP_LENGTH + 300).next_multiple_of(100).clamp(1000, w::N_FRAMES).min(2 * self.config.max_source_positions).min(len);
            let mel = Tensor::from_vec(mel, (1, bins, len), &dev)?.narrow(2, 0, frames)?;
            self.model.reset_kv_cache();
            let sound = self.model.encoder.forward(&mel, true)?;

            let mut tokens = vec![self.start];
            let first = self.scores(&tokens, &sound, true)?;
            let lang = self.languages.iter().copied().max_by(|a, b| first[*a as usize].total_cmp(&first[*b as usize]));
            tokens.extend(lang);
            tokens.extend([self.transcribe, self.plain]);
            let prefix = tokens.len();
            let mut sure = 0.;
            let mut text = Utf8::default();
            let mut out = String::new();
            for i in 0..(self.config.max_target_positions / 2).saturating_sub(prefix) {
                let mut s = self.scores(&tokens, &sound, i == 0)?;
                for t in &self.config.suppress_tokens {
                    if let Some(x) = s.get_mut(*t as usize) {
                        *x = f32::NEG_INFINITY;
                    }
                }
                for x in &mut s[self.end as usize + 1..] {
                    *x = f32::NEG_INFINITY;
                }
                if i == 0 {
                    s[self.end as usize] = f32::NEG_INFINITY;
                }
                let Some((best, top)) = s.iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1)) else { break };
                let norm: f32 = s.iter().map(|x| (x - top).exp()).sum();
                sure -= norm.ln();
                let best = best as u32;
                if best == self.end {
                    break;
                }
                tokens.push(best);
                out.push_str(&text.push(&self.words[best as usize]));
                if looping(&tokens[prefix..]) {
                    return Ok(String::new());
                }
            }
            // Silence and hiss come back as confident-looking nonsense, but the model itself is not sure of it.
            let sure = sure / (tokens.len() - prefix + 1) as f32;
            Ok(if sure < w::LOGPROB_THRESHOLD as f32 { String::new() } else { out.trim().into() })
        }

        fn scores(&mut self, tokens: &[u32], sound: &Tensor, fresh: bool) -> candle_core::Result<Vec<f32>> {
            let t = Tensor::new(tokens, sound.device())?.unsqueeze(0)?;
            let y = self.model.decoder.forward(&t, sound, fresh)?;
            let n = y.dim(D::Minus2)?;
            self.model.decoder.final_linear(&y.i((..1, n - 1..))?)?.i(0)?.i(0)?.to_vec1()
        }
    }

    /// The same few tokens over and over: Whisper has lost the thread.
    fn looping(t: &[u32]) -> bool {
        (1..=4).any(|n| t.len() >= n * 6 && t[t.len() - n * 6..].chunks(n).all(|c| c == &t[t.len() - n..]))
    }

    /// GPT-2 writes every byte as a printable character. This maps them back.
    fn byte_map() -> HashMap<char, u8> {
        let mut spare = 256;
        (0..=255u8)
            .map(|b| {
                let c = if matches!(b, 33..=126 | 161..=172 | 174..=255) {
                    b as u32
                } else {
                    spare += 1;
                    spare - 1
                };
                (char::from_u32(c).unwrap_or('?'), b)
            })
            .collect()
    }

    /// The triangular filters Whisper was trained with (Slaney's mel scale, area-normalised).
    fn mel_filters(bins: usize) -> Vec<f32> {
        let to_hz = |m: f64| if m < 15. { m * 200. / 3. } else { 1000. * ((m - 15.) * 6.4f64.ln() / 27.).exp() };
        let top = 15. + (8000f64 / 1000.).ln() * 27. / 6.4f64.ln();
        let edges: Vec<f64> = (0..bins + 2).map(|i| to_hz(top * i as f64 / (bins + 1) as f64)).collect();
        let width = w::N_FFT / 2 + 1;
        let mut out = vec![0.; bins * width];
        for b in 0..bins {
            let (lo, mid, hi) = (edges[b], edges[b + 1], edges[b + 2]);
            for k in 0..width {
                let f = k as f64 * w::SAMPLE_RATE as f64 / w::N_FFT as f64;
                let v = ((f - lo) / (mid - lo)).min((hi - f) / (hi - mid)).max(0.);
                out[b * width + k] = (v * 2. / (hi - lo)) as f32;
            }
        }
        out
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn bytes_round_trip() {
            let m = byte_map();
            assert_eq!(m.len(), 256);
            assert_eq!((m[&'Ġ'], m[&'Ċ'], m[&'a']), (b' ', b'\n', b'a'));
        }

        #[test]
        fn filters_match_the_ones_whisper_ships() {
            // `mel_80` from mel_filters.npz in the openai-whisper package, as little-endian floats.
            let want: Vec<f32> = include_bytes!("../tests/mel80.bin").chunks(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect();
            let got = mel_filters(80);
            assert_eq!(got.len(), want.len());
            for (g, w) in got.iter().zip(&want) {
                assert!((g - w).abs() < 1e-6, "{g} {w}");
            }
        }

        #[test]
        fn notices_a_loop() {
            assert!(looping(&[9, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2]));
            assert!(!looping(&[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
        }
    }
}
