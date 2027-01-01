use serde::{Serialize, Serializer};

pub type Result<T, E = Error> = std::result::Result<T, E>;

/// Messages are written to be shown to the person as they are.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Said(String),
    #[error("The app’s database could not be read or written. ({0})")]
    Db(#[from] rusqlite::Error),
    #[error("A file could not be read or written. ({0})")]
    Io(#[from] std::io::Error),
    #[error("Something arrived in a form Beats does not understand. ({0})")]
    Json(#[from] serde_json::Error),
    #[error("The connection failed. Check that this device is online, then try again. ({0})")]
    Net(#[from] Box<ureq::Error>),
    #[error("Stopped.")]
    Stopped,
}

impl Error {
    pub fn say(text: impl Into<String>) -> Self {
        Self::Said(text.into())
    }
}

impl From<ureq::Error> for Error {
    fn from(e: ureq::Error) -> Self {
        Self::Net(Box::new(e))
    }
}

impl Serialize for Error {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(self)
    }
}
