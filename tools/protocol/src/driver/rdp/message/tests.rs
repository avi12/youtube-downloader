use serde_json::json;

use crate::driver::rdp::message::*;
use crate::driver::rdp::PacketDecoder;

fn sent<P: Serialize>(kind: RequestKind, parameters: &P) -> Result<Vec<Value>> {
    PacketDecoder::default().push(&encode_request(&ActorId::new("a1"), kind, parameters)?)
}

#[test]
fn requests_keep_their_wire_shape() -> Result<()> {
    assert_eq!(
        sent(
            RequestKind::GetWatcher,
            &GetWatcherParameters::SWITCHING_TARGETS
        )?,
        [json!({"to":"a1","type":"getWatcher","isServerTargetSwitchingEnabled":true})]
    );
    assert_eq!(
        sent(RequestKind::GetWatcher, &GetWatcherParameters::default())?,
        [json!({"to":"a1","type":"getWatcher"})]
    );
    assert_eq!(
        sent(RequestKind::WatchTargets, &WatchTargetsParameters::FRAMES)?,
        [json!({"to":"a1","type":"watchTargets","targetType":"frame"})]
    );
    let evaluation = EvaluateParameters::new("x").not_eager();
    assert_eq!(
        sent(RequestKind::EvaluateJsAsync, &evaluation)?,
        [json!({"to":"a1","type":"evaluateJSAsync","text":"x","eager":false})]
    );
    Ok(())
}

#[test]
fn resource_types_use_the_wire_names() -> Result<()> {
    let kinds = [ResourceType::ConsoleMessage, ResourceType::ErrorMessage];
    assert_eq!(
        serde_json::to_value(kinds)?,
        json!(["console-message", "error-message"])
    );
    let unknown: ResourceType = serde_json::from_value(json!("network-event"))?;
    assert_eq!(unknown, ResourceType::Other);
    Ok(())
}

#[test]
fn an_addon_reply_keeps_known_fields_and_ignores_the_rest() -> Result<()> {
    let addon: Addon = serde_json::from_value(json!({
        "actor": "a", "id": "x@y", "isSystem": false,
        "manifestURL": "moz-extension://u/manifest.json", "temporarilyInstalled": true
    }))?;
    assert_eq!(
        addon.manifest_url.as_deref(),
        Some("moz-extension://u/manifest.json")
    );
    Ok(())
}
