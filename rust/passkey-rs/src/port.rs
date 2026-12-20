//! The Rust port of `packages/auth/src/passkey.ts`.

#![forbid(unsafe_code)]

use base64::Engine;
use base64::engine::general_purpose::{STANDARD_NO_PAD, URL_SAFE_NO_PAD};
use serde_json::{Value, json};

/// `String.prototype.trim`: JS white space and line terminators.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| {
        ('\u{2000}'..='\u{200A}').contains(&c)
            || "\t\n\u{B}\u{C}\r \u{A0}\u{1680}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}"
                .contains(c)
    })
}

/// `new URL(origin)` on a URL's `origin`: a URL with an opaque origin serializes it as `null`,
/// which `new URL` refuses.
fn origin_url(url: &url::Url) -> Result<url::Url, String> {
    let origin = url.origin();
    if !origin.is_tuple() {
        return Err("TypeError: Invalid URL".to_string());
    }
    url::Url::parse(&origin.ascii_serialization()).map_err(|_| "TypeError: Invalid URL".to_string())
}

/// Port of `passkeyRelyingParty` (`packages/auth/src/passkey.ts:15`).
pub fn passkey_relying_party(
    web_origin: String,
    android_cert_fingerprints: Option<Vec<String>>,
) -> Result<Option<Value>, String> {
    let Ok(url) = url::Url::parse(&web_origin) else {
        return Ok(None);
    };
    let hostname = url.host_str().unwrap_or("");
    let host = hostname.strip_prefix('[').unwrap_or(hostname);
    let host = host.strip_suffix(']').unwrap_or(host);
    if matches!(host, "localhost" | "127.0.0.1" | "::1") {
        // WebAuthn rejects IP relying parties, so loopback deployments use the localhost twin.
        let mut local = origin_url(&url)?;
        // Setting the host of a parsed tuple origin cannot fail; the original ignores a refusal.
        let _ = local.set_host(Some("localhost"));
        return Ok(Some(
            json!({ "rpID": "localhost", "origins": [local.origin().ascii_serialization()] }),
        ));
    }
    if host.parse::<std::net::IpAddr>().is_ok() || url.scheme() != "https" {
        return Ok(None);
    }
    let mut origins = vec![url.origin().ascii_serialization()];
    for fingerprint in android_cert_fingerprints.unwrap_or_default() {
        origins.extend(android_apk_key_hash_origin(fingerprint)?);
    }
    Ok(Some(json!({ "rpID": host, "origins": origins })))
}

/// Port of `androidApkKeyHashOrigin` (`packages/auth/src/passkey.ts:44`).
pub fn android_apk_key_hash_origin(fingerprint: String) -> Result<Vec<String>, String> {
    let without_colons = fingerprint.replace(':', "");
    let hex = js_trim(&without_colons);
    if hex.len() != 64 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Ok(Vec::new());
    }
    let hash: Vec<u8> = (0..32)
        .map(|i| u8::from_str_radix(&hex[2 * i..2 * i + 2], 16))
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;
    let mut encodings = vec![URL_SAFE_NO_PAD.encode(&hash)];
    let standard = STANDARD_NO_PAD.encode(&hash);
    if !encodings.contains(&standard) {
        encodings.push(standard);
    }
    Ok(encodings
        .into_iter()
        .map(|encoded| format!("android:apk-key-hash:{encoded}"))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derives_the_relying_party() {
        let rp = passkey_relying_party("http://[::1]:5173".into(), None).unwrap();
        assert_eq!(
            rp,
            Some(json!({"rpID": "localhost", "origins": ["http://localhost:5173"]}))
        );
        assert_eq!(
            passkey_relying_party("https://192.0.2.10".into(), None).unwrap(),
            None
        );
        let ff = vec!["FF"; 32].join(":");
        let origins = android_apk_key_hash_origin(ff).unwrap();
        assert_eq!(origins.len(), 2);
        assert!(origins[0].ends_with(&format!("{}8", "_".repeat(42))));
    }
}
