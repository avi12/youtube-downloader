//! Chrome `DevTools` Protocol: the targets of a debug port and the messages of a session.

mod http;
pub mod protocol;
mod target;

pub use self::http::{request as debug_port_request, Verb};
pub use self::target::{CdpTarget, TargetId, TargetKind};
use crate::error::Result;
use crate::types::Port;

/// A CDP client for one browser's debug port.
#[derive(Debug, Clone, Copy)]
pub struct CdpClient {
    port: Port,
}

impl CdpClient {
    /// A client for the browser listening on `port`.
    pub const fn new(port: Port) -> Self {
        Self { port }
    }

    /// All targets of the browser (`/json/list`).
    pub async fn list_targets(&self) -> Result<Vec<CdpTarget>> {
        Ok(serde_json::from_str(&http::get(self.port).await?)?)
    }
}
