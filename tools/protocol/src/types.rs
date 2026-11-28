//! Newtypes for values that must not be mixed up; each one validates on construction.

use std::num::NonZeroU16;

use serde::{Deserialize, Serialize};

use crate::error::Error;

/// A TCP port, never zero.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "u16", into = "u16")]
pub struct Port(NonZeroU16);

impl Port {
    /// A port, or [`Error::InvalidPort`] for zero.
    pub fn new(value: u16) -> Result<Self, Error> {
        NonZeroU16::new(value).map(Self).ok_or(Error::InvalidPort)
    }

    /// The port number.
    pub const fn get(self) -> u16 {
        self.0.get()
    }
}

impl TryFrom<u16> for Port {
    type Error = Error;

    fn try_from(value: u16) -> Result<Self, Error> {
        Self::new(value)
    }
}

impl From<Port> for u16 {
    fn from(port: Port) -> Self {
        port.get()
    }
}

#[cfg(test)]
mod tests {
    use crate::types::*;

    #[test]
    fn port_rejects_zero() {
        assert!(matches!(Port::new(0), Err(Error::InvalidPort)));
        assert_eq!(Port::new(9260).map(Port::get).ok(), Some(9260));
    }
}
