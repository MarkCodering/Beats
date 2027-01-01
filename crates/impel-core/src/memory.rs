//! Choosing which memories bear on a question.

use crate::store::Memory;
use std::collections::{HashMap, HashSet};

pub const GROUPS: [&str; 5] = ["You", "Home", "Work", "People", "Taste"];
const MOST: usize = 6;

/// Words, lower-cased and loosely stemmed. Scripts without spaces become pairs of characters.
pub fn words(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut word = String::new();
    let mut last: Option<char> = None;
    let flush = |w: &mut String, out: &mut Vec<String>| {
        if w.chars().count() > 2 && !STOP.contains(&w.as_str()) {
            for end in ["ing", "es", "s"] {
                if w.len() > end.len() + 3 && w.ends_with(end) {
                    w.truncate(w.len() - end.len());
                    break;
                }
            }
            out.push(std::mem::take(w));
        }
        w.clear();
    };
    for c in text.chars().flat_map(char::to_lowercase) {
        let dense = matches!(c as u32, 0x3040..=0x30FF | 0x3400..=0x9FFF | 0xAC00..=0xD7AF);
        if dense {
            flush(&mut word, &mut out);
            if let Some(p) = last {
                out.push(format!("{p}{c}"));
            }
            last = Some(c);
        } else {
            last = None;
            if c.is_alphanumeric() {
                word.push(c);
            } else {
                flush(&mut word, &mut out);
            }
        }
    }
    flush(&mut word, &mut out);
    out
}

const STOP: [&str; 44] = [
    "the", "and", "for", "are", "but", "not", "you", "your", "with", "that", "this", "what", "when", "how", "why", "who", "can", "should",
    "would", "could", "have", "has", "had", "was", "were", "will", "from", "about", "they", "them", "there", "then", "than", "into", "our",
    "she", "her", "him", "his", "its", "does", "did", "any", "some",
];

/// The memories worth sending with `ask`. Who the person is always comes along; the rest must share
/// words with the question, and rarer words count for more.
pub fn recall<'a>(all: &'a [Memory], ask: &str, project: Option<i64>, own: bool) -> Vec<&'a Memory> {
    let pool: Vec<&Memory> = all.iter().filter(|m| if own { m.project_id == project } else { m.project_id.is_none() || m.project_id == project }).collect();
    let bags: Vec<HashSet<String>> = pool.iter().map(|m| words(&m.text).into_iter().collect()).collect();
    let mut seen: HashMap<&str, f32> = HashMap::new();
    for w in bags.iter().flatten() {
        *seen.entry(w).or_default() += 1.;
    }
    let ask: HashSet<String> = words(ask).into_iter().collect();
    let n = pool.len() as f32;
    let mut ranked: Vec<(f32, &Memory)> = pool
        .iter()
        .zip(&bags)
        .map(|(m, bag)| {
            let shared: f32 = bag.intersection(&ask).map(|w| (1. + n / seen[w.as_str()]).ln()).sum();
            (shared + if m.group == "You" { 0.5 } else { 0. }, *m)
        })
        .filter(|(s, _)| *s > 0.)
        .collect();
    ranked.sort_by(|a, b| b.0.total_cmp(&a.0).then(b.1.uses.cmp(&a.1.uses)));
    ranked.into_iter().take(MOST).map(|(_, m)| m).collect()
}

/// Whether it is worth asking the engine if this message holds something lasting. Asking costs a
/// second or two of battery, so most messages are ruled out here.
pub fn may_teach(ask: &str) -> bool {
    let a = format!(" {} ", ask.to_lowercase().replace('’', "'"));
    [" i ", " i'm ", " i've ", " my ", " we ", " our ", " me ", "我", "私", "僕"].iter().any(|w| a.contains(w))
}

pub const TEACH: &str = "You decide what is worth remembering about a person for months. Read their message. \
If it states a lasting fact about them (where they live, their work, family, habits, tastes, or an important date), \
reply with the group and the fact in one short sentence without a name, like:\nHome: Rents a flat on Alder Street\n\
Groups: You, Home, Work, People, Taste.\nIf it is only a question, a task, a passing mood, or anything about health, money, \
passwords, religion or politics, reply exactly: NONE";

/// Reads the engine's reply to [`TEACH`].
pub fn taught(reply: &str) -> Option<(&'static str, String)> {
    let line = reply.trim().lines().next()?;
    let (g, fact) = line.split_once(':')?;
    let group = GROUPS.iter().find(|x| x.eq_ignore_ascii_case(g.trim()))?;
    let fact = fact.trim().trim_end_matches('.');
    (4..=140).contains(&fact.chars().count()).then(|| (*group, fact.to_string()))
}

/// Whether something this close is already known.
pub fn known(all: &[Memory], fact: &str) -> bool {
    let new: HashSet<String> = words(fact).into_iter().collect();
    !new.is_empty()
        && all.iter().any(|m| {
            let old: HashSet<String> = words(&m.text).into_iter().collect();
            new.intersection(&old).count() * 10 >= new.len() * 8
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(id: i64, group: &str, text: &str, project_id: Option<i64>) -> Memory {
        Memory { id, group: group.into(), text: text.into(), source: String::new(), uses: 0, project_id }
    }

    #[test]
    fn recalls_what_the_question_is_about() {
        let all = [
            m(1, "You", "Prefers short answers", None),
            m(2, "Home", "Landlord is Mr Okafor", None),
            m(3, "Taste", "Bakes on Saturdays", None),
            m(4, "Work", "項目用 TypeScript 開發", None),
        ];
        let ids = |ask| recall(&all, ask, None, false).iter().map(|m| m.id).collect::<Vec<_>>();
        assert_eq!(ids("Write to my landlord"), [2, 1]);
        assert_eq!(ids("When do I start Saturday's loaf?"), [3, 1]);
        assert_eq!(ids("這個項目怎麼測試"), [4, 1]);
        assert_eq!(ids("What is a monad?"), [1]);
    }

    #[test]
    fn a_separate_project_keeps_its_memory_to_itself() {
        let all = [m(1, "You", "Name is Ines", None), m(2, "Home", "Rent rises in March", Some(7))];
        let ids = |p, own| recall(&all, "rent in march", p, own).iter().map(|m| m.id).collect::<Vec<_>>();
        assert_eq!(ids(None, false), [1]);
        assert_eq!(ids(Some(7), false), [2, 1]);
        assert_eq!(ids(Some(7), true), [2]);
    }

    #[test]
    fn reads_only_well_formed_lessons() {
        assert_eq!(taught("Home: Rents a flat on Alder Street."), Some(("Home", "Rents a flat on Alder Street".into())));
        assert_eq!(taught("NONE"), None);
        assert_eq!(taught("The person seems nice"), None);
        assert!(known(&[m(1, "Home", "Rents a flat on Alder Street", None)], "Rents flat, Alder Street"));
    }
}
