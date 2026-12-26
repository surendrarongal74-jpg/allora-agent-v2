//! The Rust port of `packages/logging/src/bounded-event.ts`.
//!
//! Replace each `unimplemented!` with the port of the source function. Return `Err` where
//! the source throws or raises: the caller gets an error there too. After changing a
//! signature, run `rust-anything refresh` to regenerate the bindings. `rust-anything diff` checks
//! behavior against what the source recorded.

#![forbid(unsafe_code)]

use serde_json::{Map, Value, json};

const MAX_LOG_STRING_CHARS: usize = 16_384;
const MAX_LOG_EVENT_CHARS: usize = 262_144;
const ESSENTIAL_FIELDS: [&str; 5] = [
    "timestamp",
    "level",
    "message",
    "service.name",
    "error.name",
];
const STAND_IN_KEY_CHARS: usize = 128;
// Room left for the marker added to a shortened line, so adding it cannot cross the limit.
const TRUNCATED_MARKER_CHARS: usize = 32;

/// The marker a value from JS carries (`{"$undefined": true}`, `{"$num": "NaN"}`, ...).
fn marker(value: &Value) -> Option<(&str, &Value)> {
    let o = value.as_object().filter(|o| o.len() == 1)?;
    o.iter()
        .next()
        .filter(|(k, _)| k.starts_with('$'))
        .map(|(k, v)| (k.as_str(), v))
}

/// At most `limit` characters (UTF-16 units), the note saying how much was cut included.
fn cap(value: &[u16], limit: usize) -> Value {
    if value.len() <= limit {
        return crate::js::utf16_string(value);
    }
    let note: Vec<u16> = format!("… [{} characters]", value.len())
        .encode_utf16()
        .collect();
    let mut out = value[..limit.saturating_sub(note.len())].to_vec();
    out.extend(note);
    crate::js::utf16_string(&out)
}

/// `JSON.parse(JSON.stringify(value, replacer))` with the original's replacer (BigInt as its
/// digits, strings over the limit capped); `None` where stringify leaves the value out.
fn stringify(value: &Value, truncated: &mut bool) -> Option<Value> {
    let mut string = |u: Vec<u16>| {
        *truncated |= u.len() > MAX_LOG_STRING_CHARS;
        Some(cap(&u, MAX_LOG_STRING_CHARS))
    };
    match (value, marker(value)) {
        (Value::String(s), _) => string(s.encode_utf16().collect()),
        (Value::Number(n), _) if n.as_f64() == Some(0.0) => Some(json!(0)),
        (Value::Array(items), _) => Some(Value::Array(
            items
                .iter()
                .map(|i| stringify(i, truncated).unwrap_or(Value::Null))
                .collect(),
        )),
        (_, Some(("$undefined" | "$function" | "$symbol", _))) => None,
        (_, Some(("$num", v))) => Some(if v == "-0" { json!(0) } else { Value::Null }),
        (_, Some(("$date", v))) if v == "Invalid" => Some(Value::Null),
        (_, Some(("$bigint" | "$date", v))) => {
            string(v.as_str().unwrap_or_default().encode_utf16().collect())
        }
        (_, Some(("$utf16", _))) => string(crate::js::string_units(value).unwrap_or_default()),
        (_, Some(("$object", inner))) => stringify_object(inner.as_object(), truncated),
        (_, Some(_)) => Some(json!({})),
        (Value::Object(o), None) => stringify_object(Some(o), truncated),
        _ => Some(value.clone()),
    }
}

fn stringify_object(o: Option<&Map<String, Value>>, truncated: &mut bool) -> Option<Value> {
    let mut out = Map::new();
    for (k, v) in o.into_iter().flatten() {
        if let Some(v) = stringify(v, truncated) {
            out.insert(k.clone(), v);
        }
    }
    Some(wrap_marker_like(out))
}

/// A plain object whose one key looks like a marker crosses back to JS wrapped.
fn wrap_marker_like(map: Map<String, Value>) -> Value {
    let object = Value::Object(map);
    if marker(&object).is_some() {
        json!({ "$object": object })
    } else {
        object
    }
}

/// `JSON.stringify(value).length` in UTF-16 units: NaN and Infinity print as `null`, -0 as `0`,
/// a lone surrogate as a six-character escape.
fn json_len(value: &Value) -> usize {
    match (value, marker(value)) {
        (_, Some(("$num", v))) => {
            if v == "-0" {
                1
            } else {
                4
            }
        }
        (_, Some(("$utf16", _))) => {
            let u = crate::js::string_units(value).unwrap_or_default();
            let text = String::from_utf16_lossy(&u);
            json_len(&Value::String(text))
                + 5 * char::decode_utf16(u).filter(Result::is_err).count()
        }
        (_, Some(("$object", inner))) => json_len(inner),
        (Value::Array(items), _) => 1 + items.iter().map(|v| json_len(v) + 1).sum::<usize>().max(1),
        (Value::Object(o), _) => {
            1 + o
                .iter()
                .map(|(k, v)| json_len(&json!(k)) + json_len(v) + 2)
                .sum::<usize>()
                .max(1)
        }
        _ => serde_json::to_string(value)
            .unwrap_or_default()
            .encode_utf16()
            .count(),
    }
}

/// Port of `boundLogEvent` (`packages/logging/src/bounded-event.ts:24`).
pub fn bound_log_event(event: serde_json::Value) -> Result<serde_json::Value, String> {
    let mut truncated = false;
    let Some(line) = stringify(&event, &mut truncated) else {
        return stand_in(&event, "log.unserializable");
    };
    if json_len(&line) > MAX_LOG_EVENT_CHARS - TRUNCATED_MARKER_CHARS {
        return stand_in(&event, "log.oversized");
    }
    let mut line = match line {
        Value::Object(o) if marker(&Value::Object(o.clone())).is_none() => o,
        Value::Object(o) => match o.into_iter().next() {
            Some((k, Value::Object(inner))) if k == "$object" => inner,
            _ => return stand_in(&event, "log.unserializable"),
        },
        _ => return stand_in(&event, "log.unserializable"),
    };
    if truncated {
        line.insert("log.truncated".into(), Value::Bool(true));
    }
    Ok(wrap_marker_like(line))
}

fn is_essential(key: &str) -> bool {
    ESSENTIAL_FIELDS.contains(&key) || key.ends_with(".id")
}

/// `value[key]` for a value received from JS; `None` is `undefined`.
fn property<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    match marker(value) {
        Some(("$object", inner)) => inner.get(key),
        Some(_) => None,
        None => value
            .as_object()?
            .get(key)
            .filter(|v| !crate::js::is_undefined(v)),
    }
}

fn truthy(value: Option<&Value>) -> bool {
    match value.map(|v| (v, marker(v))) {
        None | Some((Value::Null | Value::Bool(false), _)) => false,
        Some((Value::Number(n), _)) => n.as_f64() != Some(0.0),
        Some((Value::String(s), _)) => !s.is_empty(),
        Some((_, Some(("$num", n)))) => n != "NaN" && n != "-0",
        Some((_, Some(("$bigint", n)))) => n != "0",
        Some((_, Some(("$utf16", u)))) => u.as_array().is_some_and(|u| !u.is_empty()),
        Some(_) => true,
    }
}

/// `Object.entries(value)` for a value that is not `null` or `undefined`.
fn entries(value: &Value) -> Vec<(String, Value)> {
    let units = |u: Vec<u16>| {
        u.iter()
            .enumerate()
            .map(|(i, c)| (i.to_string(), crate::js::utf16_string(&[*c])))
            .collect()
    };
    match (value, marker(value)) {
        (Value::String(s), _) => units(s.encode_utf16().collect()),
        (Value::Array(items), _) => items
            .iter()
            .enumerate()
            .map(|(i, v)| (i.to_string(), v.clone()))
            .collect(),
        (_, Some(("$utf16", _))) => units(crate::js::string_units(value).unwrap_or_default()),
        (_, Some(("$object", inner))) => entries(inner),
        (Value::Object(o), None) => o.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
        _ => Vec::new(),
    }
}

/// The line's plain top-level fields and its error's name and message, each shortened; if even
/// that is too large, only its message, level, service, ids and error name.
fn stand_in(event: &Value, flag: &str) -> Result<Value, String> {
    if event.is_null() || crate::js::is_undefined(event) {
        let what = if event.is_null() { "null" } else { "undefined" };
        return Err(format!(
            "TypeError: Cannot read properties of {what} (reading 'error')"
        ));
    }
    let mut fields: Vec<(String, Option<Value>)> = Vec::new();
    let error = property(event, "error");
    if truthy(error) {
        let error = error.unwrap_or(&Value::Null);
        fields.push(("error.name".into(), property(error, "name").cloned()));
        fields.push(("error.message".into(), property(error, "message").cloned()));
    }
    // Identifiers first, so a line with many fields still keeps what ties it to its run.
    let (essential, rest): (Vec<_>, Vec<_>) = entries(event)
        .into_iter()
        .partition(|(k, _)| is_essential(k));
    fields.extend(essential.into_iter().chain(rest).map(|(k, v)| (k, Some(v))));
    // The flag goes last so no field of the same name can overwrite it.
    let mut kept = plain_fields(&fields, 64, 1_024, |_| true);
    kept.insert(flag.into(), Value::Bool(true));
    if json_len(&Value::Object(kept.clone())) > MAX_LOG_EVENT_CHARS {
        kept = plain_fields(&fields, 16, 256, is_essential);
        kept.insert(flag.into(), Value::Bool(true));
    }
    Ok(wrap_marker_like(kept))
}

// At most maxFields × (key + 6 × stringChars) characters, since escaping can grow a character to six.
fn plain_fields(
    fields: &[(String, Option<Value>)],
    max_fields: usize,
    string_chars: usize,
    include: fn(&str) -> bool,
) -> Map<String, Value> {
    let mut kept = Map::new();
    let mut count = 0;
    for (field, value) in fields {
        if count >= max_fields {
            break;
        }
        let key = cap(
            &field.encode_utf16().collect::<Vec<_>>(),
            STAND_IN_KEY_CHARS,
        );
        let key = key.as_str().map_or_else(
            || String::from_utf16_lossy(&crate::js::string_units(&key).unwrap_or_default()),
            str::to_owned,
        );
        if kept.contains_key(&key) || !include(&key) {
            continue;
        }
        let kept_value = match value.as_ref().map(|v| (v, marker(v))) {
            Some((Value::String(s), _)) => cap(&s.encode_utf16().collect::<Vec<_>>(), string_chars),
            Some((_, Some(("$utf16", _)))) => cap(
                &crate::js::string_units(value.as_ref().unwrap_or(&Value::Null))
                    .unwrap_or_default(),
                string_chars,
            ),
            Some((v @ (Value::Bool(_) | Value::Number(_)), _)) | Some((v, Some(("$num", _)))) => {
                v.clone()
            }
            _ => continue,
        };
        count += 1;
        // Assigning a primitive to `__proto__` changes nothing on a plain object.
        if key != "__proto__" {
            kept.insert(key, kept_value);
        }
    }
    kept
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_bounded() {
        let e = json!({"timestamp": "t", "message": "m", "n": -0.0, "u": {"$undefined": true}});
        assert_eq!(
            bound_log_event(e),
            Ok(json!({"timestamp": "t", "message": "m", "n": 0}))
        );
        let out = bound_log_event(json!({"message": "x".repeat(16_385)})).unwrap_or_default();
        assert_eq!(out["log.truncated"], json!(true));
        assert!(
            out["message"]
                .as_str()
                .is_some_and(|s| s.ends_with("… [16385 characters]") && s.len() == 16_384 + 2)
        );
        let big: Vec<String> = (0..40).map(|_| "y".repeat(10_000)).collect();
        let e = json!({"data": big, "run.id": "r1", "error": {"name": "E", "message": "boom"}});
        let want = json!({"error.name": "E", "error.message": "boom", "run.id": "r1", "log.oversized": true});
        assert_eq!(bound_log_event(e), Ok(want));
    }

    #[test]
    fn non_objects_get_a_stand_in() {
        assert_eq!(
            bound_log_event(json!(true)),
            Ok(json!({"log.unserializable": true}))
        );
        let want = json!({"0": "a", "1": "b", "log.unserializable": true});
        assert_eq!(bound_log_event(json!("ab")), Ok(want));
        let err = "TypeError: Cannot read properties of null (reading 'error')";
        assert_eq!(bound_log_event(json!(null)), Err(err.into()));
    }
}
