//! The Rust port of `packages/core/src/locale/`.
//!
//! Time zones resolve through ICU4X's IANA parser (CLDR data), with the few legacy ids and
//! groupings where V8's ICU4C differs from CLDR spelled out below.

#![forbid(unsafe_code)]

use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Value, json};

use icu_time::zone::iana::{IanaParser, IanaParserExtended};

use crate::js;

/// Zone ids ICU4C (V8) accepts that CLDR does not know, with the CLDR zone of their target.
const LEGACY_ZONES: &[(&str, &str)] = &[
    ("act", "audrw"),
    ("aet", "ausyd"),
    ("agt", "arbue"),
    ("art", "egcai"),
    ("ast", "usanc"),
    ("bet", "brsao"),
    ("bst", "bddac"),
    ("cat", "mzmpm"),
    ("cnt", "casjf"),
    ("cst", "uschi"),
    ("ctt", "cnsha"),
    ("eat", "kenbo"),
    ("ect", "frpar"),
    ("iet", "usind"),
    ("ist", "inccu"),
    ("jst", "jptyo"),
    ("mit", "wsapw"),
    ("net", "amevn"),
    ("nst", "nzakl"),
    ("plt", "pkkhi"),
    ("pnt", "usphx"),
    ("prt", "prsju"),
    ("pst", "uslax"),
    ("sst", "sbhir"),
    ("vst", "vnsgn"),
];

/// CLDR zones that ICU4C resolves to the same zone as another one.
const MERGED_ZONES: &[(&str, &str)] = &[
    ("gmt", "utc"),
    ("cst6cdt", "uschi"),
    ("mst7mdt", "usden"),
    ("pst8pdt", "uslax"),
    ("est5edt", "usnyc"),
];

/// ICU4C's SystemV zones, each its own zone.
const SYSTEMV_ZONES: &[&str] = &[
    "ast4", "ast4adt", "cst6", "cst6cdt", "est5", "est5edt", "hst10", "mst7", "mst7mdt", "pst8",
    "pst8pdt", "yst9", "yst9ydt",
];

static OFFSET_ZONE: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: a constant pattern that compiles.
    Regex::new(r"^([+\-\x{2212}])([01][0-9]|2[0-3])(?::?([0-5][0-9]))?$").expect("valid pattern")
});

/// `String.prototype.trim`: JS white space and line terminators.
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| {
        ('\u{2000}'..='\u{200A}').contains(&c)
            || "\t\n\u{B}\u{C}\r \u{A0}\u{1680}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}"
                .contains(c)
    })
}

/// An offset zone (`+05:30`) in the form `resolvedOptions` reports it.
fn offset_zone(zone: &str) -> Option<String> {
    let caps = OFFSET_ZONE.captures(zone)?;
    let minutes = caps.get(3).map_or("00", |m| m.as_str());
    let zero = &caps[2] == "00" && minutes == "00";
    let sign = if &caps[1] == "+" || zero { "+" } else { "-" };
    Some(format!("{sign}{}:{minutes}", &caps[2]))
}

/// The zone `new Intl.DateTimeFormat("en-US", { timeZone })` resolves to, as a key equal for
/// every alias of one zone, or `None` where that throws a `RangeError`.
fn zone_key(zone: &str) -> Option<String> {
    if let Some(offset) = offset_zone(zone) {
        return Some(offset);
    }
    let lower = zone.to_ascii_lowercase();
    if let Some(name) = lower
        .strip_prefix("systemv/")
        .filter(|n| SYSTEMV_ZONES.contains(n))
    {
        return Some(format!("systemv/{name}"));
    }
    let id = match LEGACY_ZONES.iter().find(|(legacy, _)| *legacy == lower) {
        Some((_, id)) => (*id).to_string(),
        None => IanaParser::new().parse(zone).as_str().to_string(),
    };
    if id == "unk" {
        return None;
    }
    let merged = MERGED_ZONES.iter().find(|(from, _)| *from == id);
    Some(merged.map_or(id, |(_, to)| (*to).to_string()))
}

/// Port of `localTimezone` (`packages/core/src/locale/device-timezone.ts:2`).
pub fn local_timezone() -> Result<String, String> {
    let system = match std::env::var("TZ") {
        Ok(tz) => Some(tz.trim_start_matches(':').to_string()),
        Err(_) => iana_time_zone::get_timezone().ok(),
    };
    let Some(zone) = system.filter(|z| zone_key(z).is_some()) else {
        return Ok("UTC".to_string());
    };
    if zone_key(&zone).as_deref() == Some("utc") {
        return Ok("UTC".to_string());
    }
    Ok(offset_zone(&zone)
        .unwrap_or_else(|| IanaParserExtended::new().parse(&zone).canonical.to_string()))
}

/// What `canonicalTimeZone` returns: a resolved zone, or its argument as it was.
enum Canonical {
    Zone(String),
    Raw(Value),
}

/// `canonicalTimeZone` on any value: `undefined` takes the runtime's zone, anything else is
/// converted to a string first.
fn canonical(zone: &Value) -> Canonical {
    if js::is_undefined(zone) {
        let local = local_timezone().unwrap_or_default();
        return Canonical::Zone(zone_key(&local).unwrap_or(local));
    }
    zone_key(&js_to_string(zone)).map_or_else(|| Canonical::Raw(zone.clone()), Canonical::Zone)
}

/// `canonicalTimeZone(a) === canonicalTimeZone(b)`.
fn same_canonical(a: &Value, b: &Value) -> bool {
    match (canonical(a), canonical(b)) {
        (Canonical::Zone(a), Canonical::Zone(b)) => a == b,
        (Canonical::Raw(a), Canonical::Raw(b)) => strictly_equal(&a, &b),
        _ => false,
    }
}

/// Port of `sameTimeZone` (`packages/core/src/locale/device-timezone.ts:15`).
pub fn same_time_zone(a: String, b: String) -> Result<bool, String> {
    Ok(a == b || same_canonical(&Value::String(a), &Value::String(b)))
}

/// The `shortOffset` name of a fixed `Etc/` zone at the epoch, as en-US formats it.
fn etc_offset_name(zone: &str) -> Option<String> {
    let key = zone_key(zone)?;
    if key == "utc" {
        return Some("GMT+0".to_string());
    }
    // CLDR names Etc/GMT-9, nine hours ahead of UTC, `utce09`.
    let (sign, hours) = match (key.strip_prefix("utce"), key.strip_prefix("utcw")) {
        (Some(hours), _) => ("+", hours),
        (_, Some(hours)) => ("-", hours),
        _ => return None,
    };
    Some(format!("GMT{sign}{}", hours.trim_start_matches('0')))
}

/// Port of `timeZonePlace` (`packages/core/src/locale/device-timezone.ts:24`).
pub fn time_zone_place(zone: String) -> Result<String, String> {
    if zone.starts_with("Etc/")
        && let Some(offset) = etc_offset_name(&zone)
    {
        return Ok(offset);
    }
    let last = zone.rsplit('/').next().unwrap_or(&zone);
    Ok(last.replace('_', " "))
}

/// `===` between two values that are not the same object: objects never match.
fn strictly_equal(a: &Value, b: &Value) -> bool {
    let primitive = |v: &Value| !(v.is_object() || v.is_array()) || js::as_number(v).is_some();
    primitive(a) && primitive(b) && js::as_number(a).map_or(a == b, |n| js::as_number(b) == Some(n))
}

/// `sameTimeZone` as `deviceTimezoneStep` calls it, with whatever its arguments hold
/// (`None` is a property that reads `undefined`).
fn same_zone_value(a: Option<&Value>, b: Option<&Value>) -> bool {
    let undefined = js::undefined();
    let (a, b) = (a.unwrap_or(&undefined), b.unwrap_or(&undefined));
    let both_undefined = js::is_undefined(a) && js::is_undefined(b);
    both_undefined || strictly_equal(a, b) || same_canonical(a, b)
}

/// JS truthiness of a value.
fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::String(s) => !s.is_empty(),
        _ if js::is_undefined(v) => false,
        _ => js::as_number(v).is_none_or(|n| n != 0.0 && !n.is_nan()),
    }
}

/// Port of `deviceTimezoneStep` (`packages/core/src/locale/device-timezone.ts:49`).
pub fn device_timezone_step(
    device: String,
    account: Value,
    kept: Value,
) -> Result<Option<String>, String> {
    if account.is_null() {
        return Ok(Some("adopt".to_string()));
    }
    let device = Value::String(device);
    if same_zone_value(Some(&account), Some(&device)) {
        return Ok(None);
    }
    // `kept.device` reads `undefined` on a primitive, an array or a marker (`$date`, `$map`).
    let marker = kept
        .as_object()
        .is_some_and(|o| o.len() == 1 && o.keys().all(|k| k.starts_with('$')));
    let field = |key: &str| {
        kept.as_object()
            .filter(|_| !marker)
            .and_then(|o| o.get(key))
    };
    if truthy(&kept)
        && same_zone_value(field("device"), Some(&device))
        && same_zone_value(field("account"), Some(&account))
    {
        return Ok(None);
    }
    Ok(Some("ask".to_string()))
}

/// Port of `parseKeptTimezone` (`packages/core/src/locale/device-timezone.ts:61`).
pub fn parse_kept_timezone(value: Value) -> Result<Option<Value>, String> {
    // Only a plain object can carry both strings; markers (`$date`, `$map`, ...) carry neither.
    let (Some(device), Some(account)) = (
        value.get("device").and_then(Value::as_str),
        value.get("account").and_then(Value::as_str),
    ) else {
        return Ok(None);
    };
    Ok(Some(json!({ "device": device, "account": account })))
}

/// Port of `textDirectionForLocale` (`packages/core/src/locale/text-direction.ts:11`).
pub fn text_direction_for_locale(locale_tag: String) -> Result<String, String> {
    let normalized = js_trim(&locale_tag).to_lowercase();
    let primary = normalized.split(['-', '_']).next().unwrap_or(&normalized);
    let rtl = ["ar", "fa", "he", "ur", "ks", "sd"].contains(&primary);
    Ok(if rtl { "rtl" } else { "ltr" }.to_string())
}

/// `String(value)` for the values a placeholder can take.
fn js_to_string(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".to_string(),
        Value::Array(items) => items
            .iter()
            .map(|v| match v {
                Value::Null => String::new(),
                v if js::is_undefined(v) => String::new(),
                v => js_to_string(v),
            })
            .collect::<Vec<_>>()
            .join(","),
        _ if js::is_undefined(value) => "undefined".to_string(),
        _ => match js::as_number(value) {
            Some(n) => js::number_to_string(n),
            None => "[object Object]".to_string(),
        },
    }
}

static PLACEHOLDER: LazyLock<Regex> = LazyLock::new(|| {
    // INFALLIBLE: a constant pattern that compiles.
    Regex::new(r"\{([A-Za-z0-9_]+)\}").expect("valid pattern")
});

/// Port of `translate` (`packages/core/src/locale/translate.ts:5`).
pub fn translate(
    catalog: Option<Value>,
    message: String,
    values: Option<Value>,
) -> Result<String, String> {
    let template = match catalog.as_ref().and_then(|c| c.get(&message)) {
        Some(Value::String(s)) => s.clone(),
        Some(_) => return Err("TypeError: template.replace is not a function".to_string()),
        None => message,
    };
    let Some(values) = values.filter(|v| !js::is_undefined(v)) else {
        return Ok(template);
    };
    let filled = PLACEHOLDER.replace_all(&template, |caps: &regex::Captures| {
        match values.get(&caps[1]) {
            Some(value) => js_to_string(value),
            None => caps[0].to_string(),
        }
    });
    Ok(filled.into_owned())
}

fn ui_locale_candidate(raw: Option<&str>) -> String {
    let Some(raw) = raw.filter(|r| !r.is_empty()) else {
        return "en".to_string();
    };
    let normalized = js_trim(raw).to_lowercase().replace('_', "-");
    let is = |code: &str| normalized == code || normalized.starts_with(&format!("{code}-"));
    if is("pt") {
        return "pt-BR".to_string();
    }
    if is("es") {
        return "es".to_string();
    }
    // `iw` is the legacy ISO 639 code for Hebrew.
    if is("iw") {
        return "he".to_string();
    }
    let mut parts = normalized.split('-');
    let language = parts.next().unwrap_or("");
    let script_or_region = parts.next();
    if language == "zh" {
        let traditional = matches!(script_or_region, Some("hant" | "tw" | "hk" | "mo"));
        return if traditional { "zh-TW" } else { "zh-CN" }.to_string();
    }
    language.to_string()
}

/// Port of `matchUiLocale` (`packages/core/src/locale/ui-locale.ts:49`).
pub fn match_ui_locale(raw: Option<String>, supported: Vec<String>) -> Result<Value, String> {
    let candidate = ui_locale_candidate(raw.as_deref());
    Ok(Value::String(if supported.contains(&candidate) {
        candidate
    } else {
        "en".to_string()
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_zone_aliases_and_offsets() {
        assert!(same_time_zone("Asia/Kolkata".into(), "asia/calcutta".into()).unwrap());
        assert!(!same_time_zone("Europe/Oslo".into(), "Europe/Berlin".into()).unwrap());
        assert!(same_time_zone("-0000".into(), "+00:00".into()).unwrap());
        assert!(same_time_zone("PST".into(), "US/Pacific".into()).unwrap());
        assert!(same_time_zone("GMT".into(), "Etc/UTC".into()).unwrap());
        assert_eq!(time_zone_place("Etc/GMT-9".into()).unwrap(), "GMT+9");
        assert_eq!(
            time_zone_place("America/New_York".into()).unwrap(),
            "New York"
        );
        let ui = match_ui_locale(Some("zh_Hant_CN".into()), vec!["zh-TW".into()]).unwrap();
        assert_eq!(ui, "zh-TW");
    }
}
