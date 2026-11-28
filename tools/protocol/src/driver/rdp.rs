//! Firefox's remote debugging protocol: its `<len>:<json>` framing and its messages.

pub mod message;
mod packet;

pub use self::packet::{encode_packet, PacketDecoder};
