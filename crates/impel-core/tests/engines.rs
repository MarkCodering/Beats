//! Puts real model files through the real engines. The weights are random (see scripts/fixtures.py).

use impel_core::{Engine, Llama, Options};
use std::{
    path::Path,
    sync::{Arc, Mutex},
};

fn write(e: &Llama, prompt: &str, n: usize, stop_after: usize) -> (String, impel_core::Stats) {
    let out = Arc::new(Mutex::new((String::new(), 0)));
    let into = out.clone();
    let stats = e
        .generate(
            prompt,
            Options { max_tokens: n, temperature: 0. },
            Box::new(move |t| {
                let mut o = into.lock().unwrap();
                o.0.push_str(t);
                o.1 += usize::from(!t.is_empty());
                o.1 < stop_after
            }),
        )
        .unwrap();
    let text = out.lock().unwrap().0.clone();
    (text, stats)
}

#[test]
fn llama_reads_writes_stops_and_picks_up_where_it_was() {
    let e = Llama::default();
    assert!(e.count("hello").unwrap_err().to_string().contains("No engine"));
    assert!(e.load(Path::new("nowhere.gguf"), 512).is_err());
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/tiny.gguf");
    e.load(&file, 2048).unwrap();
    assert_eq!(e.count("hello").unwrap(), 5);

    // Longer than one batch, so that reading in pieces is covered too.
    let prompt = "<|im_start|>user\n".to_string() + &"The lease renews in March. ".repeat(40);
    let (first, s) = write(&e, &prompt, 24, usize::MAX);
    assert_eq!((s.reused, s.tokens), (0, 24));
    assert!(s.prompt_tokens > 1000 && !first.is_empty());

    // The same question gets the same answer whether or not it was still in memory.
    let (again, s) = write(&e, &prompt, 24, usize::MAX);
    assert_eq!(again, first);
    assert_eq!(s.reused, s.prompt_tokens - 1);

    let (_, s) = write(&e, &format!("{prompt}{first}"), 4, usize::MAX);
    assert!(s.reused >= 1000, "a longer chat should not be read from the start: {s:?}");

    let (_, s) = write(&e, &prompt, 500, 3);
    assert!(s.tokens < 40, "{s:?}");

    let long = "word ".repeat(2000);
    let e2 = e.generate(&long, Options { max_tokens: 1, temperature: 0. }, Box::new(|_| true));
    assert!(e2.unwrap_err().to_string().contains("more than this engine can read"));
    e.unload();
    assert!(e.count("x").is_err());
}
