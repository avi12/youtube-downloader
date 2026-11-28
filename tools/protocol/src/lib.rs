//! The pieces of the Chrome `DevTools` Protocol and Firefox's remote debugging protocol (RDP) the
//! `ytdl` debugging and release commands speak: target lookup, wire messages and packet framing.

pub mod driver;
pub mod error;
pub mod types;

pub use error::{Error, Result};
