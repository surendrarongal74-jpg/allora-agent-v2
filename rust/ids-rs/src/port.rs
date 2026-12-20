//! The Rust port of `packages/logging/src/ids.ts`.
//!
//! Replace each `unimplemented!` with the port of the source function. Return `Err` where
//! the source throws or raises: the caller gets an error there too. After changing a
//! signature, run `rust-anything refresh` to regenerate the bindings. `rust-anything diff` checks
//! behavior against what the source recorded.

#![forbid(unsafe_code)]

const ZERO_TRACE: &str = "00000000000000000000000000000000";
const ZERO_SPAN: &str = "0000000000000000";

/// JS `String.prototype.trim`: WhiteSpace (with U+FEFF) and LineTerminator, unlike
/// `str::trim`, which also strips U+0085 and keeps U+FEFF.
fn js_trim(s: &str) -> &str {
    fn is_js_space(c: char) -> bool {
        matches!(
            c,
            '\u{9}'..='\u{D}'
                | ' '
                | '\u{A0}'
                | '\u{1680}'
                | '\u{2000}'..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
        )
    }
    s.trim_matches(is_js_space)
}

fn is_lower_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Port of `isValidRequestId` (`packages/logging/src/ids.ts:20`).
///
/// `/^[\w.:-]{1,128}$/` without the `u` flag: `\w` is ASCII only, so every accepted
/// character is one UTF-16 unit and the byte length is the JS length.
pub fn is_valid_request_id(value: Option<String>) -> Result<bool, String> {
    Ok(value.is_some_and(|v| {
        (1..=128).contains(&v.len())
            && v.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-'))
    }))
}

/// Port of `parseTraceparent` (`packages/logging/src/ids.ts:30`).
pub fn parse_traceparent(value: Option<String>) -> Result<Option<serde_json::Value>, String> {
    let Some(value) = value.filter(|v| !v.is_empty()) else {
        return Ok(None);
    };
    // `/^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/` on the trimmed value.
    let parts: Vec<&str> = js_trim(&value).split('-').collect();
    let [version, trace_id, span_id, flags] = parts.as_slice() else {
        return Ok(None);
    };
    if *version != "00"
        || !is_lower_hex(trace_id, 32)
        || !is_lower_hex(span_id, 16)
        || !is_lower_hex(flags, 2)
    {
        return Ok(None);
    }
    if *trace_id == ZERO_TRACE || *span_id == ZERO_SPAN {
        return Ok(None);
    }
    Ok(Some(serde_json::json!({
        "traceId": trace_id,
        "spanId": span_id,
        "flags": flags,
    })))
}

/// Port of `formatTraceparent` (`packages/logging/src/ids.ts:41`); `flags` defaults to `"01"`.
pub fn format_traceparent(
    trace_id: String,
    span_id: String,
    flags: Option<String>,
) -> Result<String, String> {
    let flags = flags.unwrap_or_else(|| "01".to_owned());
    Ok(format!("00-{trace_id}-{span_id}-{flags}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_ids() {
        assert_eq!(is_valid_request_id(Some("a.b:c-d_1".into())), Ok(true));
        assert_eq!(is_valid_request_id(Some(String::new())), Ok(false));
        assert_eq!(is_valid_request_id(Some("x".repeat(129))), Ok(false));
        assert_eq!(is_valid_request_id(Some("é".into())), Ok(false));
        assert_eq!(is_valid_request_id(None), Ok(false));
    }

    #[test]
    fn traceparents() {
        let t = "0af7651916cd43dd8448eb211c80319c";
        let s = "b7ad6b7169203331";
        let header = format!(" 00-{t}-{s}-01\u{feff}");
        assert_eq!(
            parse_traceparent(Some(header)),
            Ok(Some(
                serde_json::json!({"traceId": t, "spanId": s, "flags": "01"})
            ))
        );
        assert_eq!(
            parse_traceparent(Some(format!("00-{ZERO_TRACE}-{s}-01"))),
            Ok(None)
        );
        assert_eq!(
            parse_traceparent(Some(format!("00-{t}-{s}-01\u{85}"))),
            Ok(None)
        );
        assert_eq!(
            format_traceparent(t.into(), s.into(), None),
            Ok(format!("00-{t}-{s}-01"))
        );
    }
}
