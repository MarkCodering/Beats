//! Impel's core. Everything here runs on the device it is installed on.
//!
//! The phone and desktop shells, and the development server, all drive the app through
//! [`App::call`]; anything that happens later (words arriving, a download moving) comes back
//! through the [`Sink`] the app was opened with.

mod app;
mod catalog;
mod engine;
mod error;
mod mcp;
mod memory;
mod prompt;
mod schedule;
mod speech;
mod store;
mod tools;
mod vault;

pub use app::{App, Config, Form, Sink};
pub use catalog::Model;
#[cfg(feature = "llama")]
pub use engine::Llama;
pub use engine::{Engine, Options, Stats};
pub use error::{Error, Result};
