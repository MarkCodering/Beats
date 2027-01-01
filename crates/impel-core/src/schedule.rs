//! When a scheduled task is owed.

use chrono::{DateTime, Datelike, Days, Local, NaiveTime, TimeZone};

/// The latest time at or before `now` that a task was meant to run, if that is after `since`.
/// A device that slept through several runs therefore owes only one.
pub fn due<Z: TimeZone>(days: u8, time: &str, since: i64, now: &DateTime<Z>) -> bool {
    let Ok(at) = NaiveTime::parse_from_str(time, "%H:%M") else { return false };
    (0..=7).any(|back| {
        let Some(day) = now.date_naive().checked_sub_days(Days::new(back)) else { return false };
        if days >> day.weekday().num_days_from_monday() & 1 == 0 {
            return false;
        }
        // `earliest` is empty for a time that the clocks skipped in spring; that day is let go.
        now.timezone().from_local_datetime(&day.and_time(at)).earliest().is_some_and(|t| t.timestamp() <= now.timestamp() && t.timestamp() > since)
    })
}

pub fn due_now(days: u8, time: &str, since: i64) -> bool {
    due(days, time, since, &Local::now())
}

pub fn valid(days: u8, time: &str) -> bool {
    days > 0 && days < 128 && NaiveTime::parse_from_str(time, "%H:%M").is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;

    fn t(d: u32, h: u32, m: u32) -> DateTime<Utc> {
        // 28 December 2026 is a Monday.
        Utc.with_ymd_and_hms(2026, 12, d, h, m, 0).unwrap()
    }

    #[test]
    fn runs_once_on_its_day_and_catches_up_once_after_sleeping() {
        let weekdays = 0b0011111;
        let since = t(28, 6, 0).timestamp();
        assert!(!due(weekdays, "07:30", since, &t(28, 7, 29)));
        assert!(due(weekdays, "07:30", since, &t(28, 7, 30)));
        assert!(!due(weekdays, "07:30", t(28, 7, 30).timestamp(), &t(28, 7, 31)));
        assert!(due(weekdays, "07:30", since, &t(31, 5, 0)), "slept for three days");
        assert!(!due(weekdays, "07:30", t(31, 5, 0).timestamp(), &t(31, 5, 1)), "owes only one");
    }

    #[test]
    fn waits_for_the_right_day() {
        let sunday = 0b1000000;
        assert!(!due(sunday, "18:00", t(28, 0, 0).timestamp(), &t(31, 23, 0)));
        assert!(due(sunday, "18:00", t(26, 0, 0).timestamp(), &t(28, 9, 0)));
        assert!(!valid(0, "09:00") && !valid(1, "25:00") && valid(1, "09:00"));
    }
}
