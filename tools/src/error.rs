//! The one error type of the tooling binary.

use std::process::ExitCode;

use thiserror::Error;

use crate::cdp::wire::CdpError;
use crate::firefox::FirefoxError;
use crate::release::ReleaseError;

const EXIT_FAILURE: u8 = 1;
const EXIT_USAGE: u8 = 2;

/// Everything that can go wrong in a tool command.
#[derive(Debug, Error)]
#[non_exhaustive]
pub(crate) enum Error {
    /// The CDP or RDP protocol library failed.
    #[error(transparent)]
    Library(#[from] ytdl_protocol::Error),
    /// A `cdp` command failed.
    #[error(transparent)]
    Cdp(#[from] CdpError),
    /// A `firefox` command failed.
    #[error(transparent)]
    Firefox(#[from] FirefoxError),
    /// A `release` command failed.
    #[error(transparent)]
    Release(#[from] ReleaseError),
}

impl Error {
    /// The process exit code: 2 when the command could not run, 1 when it ran and failed.
    pub(crate) fn exit_code(&self) -> ExitCode {
        ExitCode::from(if self.is_usage() {
            EXIT_USAGE
        } else {
            EXIT_FAILURE
        })
    }

    fn is_usage(&self) -> bool {
        match self {
            Self::Release(error) => error.is_script_error(),
            _ => false,
        }
    }
}

/// The tooling's result type.
pub(crate) type Result<T> = std::result::Result<T, Error>;
