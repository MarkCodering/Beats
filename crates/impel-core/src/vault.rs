//! Files on their way into the Vault, and the words inside them.

use crate::{Error, Result};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

/// The most text kept from one file. A long book is about 1.5 MB.
const MOST_TEXT: usize = 4 << 20;

pub fn kind(name: &str, mime: &str) -> &'static str {
    if mime.starts_with("image/") {
        return "pic";
    }
    match extension(name).as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" | "svg" => "pic",
        "pdf" | "doc" | "docx" | "txt" | "md" | "rtf" | "pages" | "epub" => "doc",
        _ => "data",
    }
}

fn extension(name: &str) -> String {
    Path::new(name).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

/// A name for the file on disk that owes nothing to the name it came with, apart from a tame extension.
pub fn file_name(name: &str) -> String {
    use std::sync::atomic::{AtomicU32, Ordering};
    static N: AtomicU32 = AtomicU32::new(0);
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_micros());
    let ext: String = extension(name).chars().filter(char::is_ascii_alphanumeric).take(8).collect();
    format!("{t:x}-{:x}{}{ext}", N.fetch_add(1, Ordering::Relaxed), if ext.is_empty() { "" } else { "." })
}

/// The words in a file, or nothing if it has none Impel can read.
pub fn text(path: &Path, name: &str) -> String {
    let out = match extension(name).as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" | "mp3" | "m4a" | "wav" | "mp4" | "mov" | "zip" => return String::new(),
        "pdf" => pdf(path),
        "docx" => docx(path).unwrap_or_default(),
        _ => written(path).unwrap_or_default(),
    };
    clip(out.replace('\0', ""))
}

fn clip(mut s: String) -> String {
    if s.len() > MOST_TEXT {
        let mut at = MOST_TEXT;
        while !s.is_char_boundary(at) {
            at -= 1;
        }
        s.truncate(at);
    }
    s
}

/// The PDF reader panics on some broken files, so it works on a thread that is allowed to fail.
fn pdf(path: &Path) -> String {
    let path = PathBuf::from(path);
    std::thread::Builder::new()
        .stack_size(8 << 20)
        .spawn(move || pdf_extract::extract_text(&path).unwrap_or_default())
        .ok()
        .and_then(|t| t.join().ok())
        .unwrap_or_default()
        .trim()
        .into()
}

fn docx(path: &Path) -> Result<String> {
    let bad = |_| Error::say("That Word file could not be opened.");
    let mut z = zip::ZipArchive::new(fs::File::open(path)?).map_err(bad)?;
    let mut xml = String::new();
    z.by_name("word/document.xml").map_err(bad)?.take(64 << 20).read_to_string(&mut xml)?;
    let mut out = String::new();
    let mut rest = xml.as_str();
    while let Some(open) = rest.find('<') {
        out.push_str(&rest[..open]);
        let Some(close) = rest[open..].find('>') else { break };
        let tag = &rest[open + 1..open + close];
        match tag.split([' ', '/']).next().unwrap_or_default() {
            "w:tab" => out.push('\t'),
            "w:br" => out.push('\n'),
            "" if tag == "/w:p" || tag == "/w:tr" => out.push('\n'),
            "" if tag == "/w:tc" => out.push('\t'),
            _ => {}
        }
        rest = &rest[open + close + 1..];
    }
    Ok(out.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&").trim().into())
}

/// Plain text of any kind. Something with this many control characters is not text.
fn written(path: &Path) -> Result<String> {
    let mut bytes = Vec::new();
    fs::File::open(path)?.take(MOST_TEXT as u64).read_to_end(&mut bytes)?;
    let odd = bytes.iter().take(4096).filter(|b| **b < 9 || (14..32).contains(*b)).count();
    if odd * 50 > bytes.len().min(4096) {
        return Ok(String::new());
    }
    Ok(String::from_utf8_lossy(&bytes).trim_start_matches('\u{FEFF}').into())
}

/// Checks a drawing before it is kept: one svg element, no scripts and nothing that reaches out.
pub fn tame_svg(svg: &str) -> Option<String> {
    let s = svg.trim();
    let low = s.to_lowercase();
    let shaped = low.starts_with("<svg") && low.ends_with("</svg>") && low.contains("viewbox") && s.len() < 200_000;
    let risky = ["<script", "<foreignobject", "<iframe", "<image", "<use", "<!", "<style", "javascript:", "href", "url(", "@import"];
    if !shaped || has_handler(&low) || risky.iter().any(|r| low.contains(r)) {
        return None;
    }
    Some(if low.contains("xmlns=") { s.into() } else { format!("<svg xmlns=\"http://www.w3.org/2000/svg\"{}", &s[4..]) })
}

/// Finds anything like `onload = `, however it is spaced.
fn has_handler(low: &str) -> bool {
    low.match_indices("on").any(|(i, _)| {
        let starts = !low[..i].ends_with(|c: char| c.is_ascii_alphanumeric() || c == '-');
        starts && low[i + 2..].trim_start_matches(|c: char| c.is_ascii_lowercase()).trim_start().starts_with('=')
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn reads_words_out_of_text_and_word_files() {
        let d = tempfile::tempdir().unwrap();
        let t = d.path().join("a");
        fs::write(&t, "\u{FEFF}Lease, 14 pages").unwrap();
        assert_eq!(text(&t, "lease.txt"), "Lease, 14 pages");
        fs::write(&t, [0u8, 1, 2, 3, 0, 1, 2, 3]).unwrap();
        assert_eq!(text(&t, "thing.bin"), "");
        fs::write(&t, b"%PDF-1.4 nonsense").unwrap();
        assert_eq!(text(&t, "broken.pdf"), "");

        let mut z = zip::ZipWriter::new(fs::File::create(&t).unwrap());
        z.start_file("word/document.xml", zip::write::SimpleFileOptions::default()).unwrap();
        z.write_all(b"<w:document><w:p><w:r><w:t xml:space=\"preserve\">Rent &amp; repairs</w:t></w:r></w:p><w:p><w:t>Notice</w:t></w:p></w:document>").unwrap();
        z.finish().unwrap();
        assert_eq!(text(&t, "lease.docx"), "Rent & repairs\nNotice");
    }

    #[test]
    fn stored_names_cannot_leave_the_vault() {
        let n = file_name("../../etc/pass wd.t/x?t");
        assert!(!n.contains(['/', '\\', ' ', '?']) && !n.contains(".."), "{n}");
        assert_ne!(file_name("a.png"), file_name("a.png"));
        assert_eq!(kind("a.PDF", ""), "doc");
    }

    #[test]
    fn drawings_with_scripts_are_refused() {
        assert!(tame_svg("<svg viewBox=\"0 0 9 9\"><circle r=\"3\"/></svg>").unwrap().contains("xmlns"));
        for bad in [
            "<svg viewBox=\"0 0 9 9\"><script>x</script></svg>",
            "<svg viewBox=\"0 0 9 9\" onload=\"x()\"></svg>",
            "<svg viewBox=\"0 0 9 9\"\nonload = \"x()\"></svg>",
            "<svg viewBox=\"0 0 9 9\"onload=\"x()\"></svg>",
            "<svg viewBox=\"0 0 9 9\"><image href=\"https://x\"/></svg>",
        ] {
            assert!(tame_svg(bad).is_none(), "{bad}");
        }
    }
}
