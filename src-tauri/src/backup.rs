//! Keeps Impel's folder out of iCloud and computer backups.

use impel_core::Error;
use objc2_foundation::{NSNumber, NSString, NSURLIsExcludedFromBackupKey, NSURL};
use std::path::Path;

pub fn leave_out(dir: &Path) -> Result<(), Error> {
    let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(&dir.to_string_lossy()), true);
    let yes = NSNumber::new_bool(true);
    // SAFETY: the key is a constant that Foundation provides, and it takes a boolean number.
    unsafe { url.setResourceValue_forKey_error(Some(&yes), NSURLIsExcludedFromBackupKey) }.map_err(|e| Error::say(format!("This iPhone would not keep Impel out of its backups. ({e})")))
}
