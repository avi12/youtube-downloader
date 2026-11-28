//! The one error type of the library. The binary only prints it.

use thiserror::Error;

/// Everything that can go wrong while talking to a browser.
#[derive(Debug, Error)]
#[non_exhaustive]
pub enum Error {
    /// A port number of zero.
    #[error("port 0 is not a usable port")]
    InvalidPort,
    /// Reading or writing a socket failed.
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
    /// A JSON message did not parse or did not match its type.
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
    /// A browser debugging protocol peer sent something unexpected.
    #[error("protocol: {0}")]
    Protocol(String),
    /// A wait ran out.
    #[error("timed out waiting for {0}")]
    Timeout(&'static str),
}

/// The library's result type.
pub type Result<T> = std::result::Result<T, Error>;
