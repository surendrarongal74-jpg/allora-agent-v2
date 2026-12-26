//! The Rust port of `packages/contracts/src/personal-calendar/`.
//!
//! Replace each `unimplemented!` with the port of the source function. Return `Err` where
//! the source throws or raises: the caller gets an error there too. After changing a
//! signature, run `rust-anything refresh` to regenerate the bindings. `rust-anything diff` checks
//! behavior against what the source recorded.

#![forbid(unsafe_code)]

use serde_json::Value;

/// `value[key]` as JS reads it; `Err` is the TypeError reading a property of `null` or
/// `undefined`. Only an object (not a marker such as a Map) has the keys read here.
fn read(value: &Value, key: &str) -> Result<Value, String> {
    match value {
        Value::Null => Err(format!(
            "TypeError: Cannot read properties of null (reading '{key}')"
        )),
        v if crate::js::is_undefined(v) => Err(format!(
            "TypeError: Cannot read properties of undefined (reading '{key}')"
        )),
        Value::Object(o) if !is_marker(value) => {
            Ok(o.get(key).cloned().unwrap_or_else(crate::js::undefined))
        }
        _ => Ok(crate::js::undefined()),
    }
}

fn is_marker(value: &Value) -> bool {
    value
        .as_object()
        .is_some_and(|o| o.len() == 1 && o.keys().all(|k| k.starts_with('$')))
}

/// Port of `calendarOperationSource` (`packages/contracts/src/personal-calendar/personal-calendar.ts:165`).
pub fn calendar_operation_source(
    operation: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let input = read(&operation, "input");
    if read(&operation, "action")? == "list_calendars" {
        return read(&input?, "source");
    }
    let input = input?;
    // `"calendar" in input` throws unless `input` is an object (an array included).
    let has_calendar = match &input {
        Value::Object(o) if !is_marker(&input) => o.contains_key("calendar"),
        Value::Array(_) => false,
        other => {
            let shown = match other {
                Value::String(s) => s.clone(),
                Value::Null => "null".into(),
                v if crate::js::is_undefined(v) => "undefined".into(),
                v => v.to_string(),
            };
            return Err(format!(
                "TypeError: Cannot use 'in' operator to search for 'calendar' in {shown}"
            ));
        }
    };
    if has_calendar {
        read(&read(&input, "calendar")?, "source")
    } else {
        Ok(Value::String("device".into()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn source_of_each_action() {
        let op = json!({"action": "list_calendars", "input": {"source": "connected"}});
        assert_eq!(calendar_operation_source(op), Ok(json!("connected")));
        let op =
            json!({"action": "list_calendar_events", "input": {"calendar": {"source": "device"}}});
        assert_eq!(calendar_operation_source(op), Ok(json!("device")));
        let op = json!({"action": "list_reminders", "input": {}});
        assert_eq!(calendar_operation_source(op), Ok(json!("device")));
    }

    #[test]
    fn bad_inputs_throw() {
        let op = json!({"action": "list_reminders", "input": 5});
        let err = "TypeError: Cannot use 'in' operator to search for 'calendar' in 5";
        assert_eq!(calendar_operation_source(op), Err(err.into()));
        let err = "TypeError: Cannot read properties of null (reading 'action')";
        assert_eq!(calendar_operation_source(Value::Null), Err(err.into()));
    }
}
