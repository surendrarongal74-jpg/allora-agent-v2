//! The Rust port of `packages/contracts/src/text/`.
//!
//! JS strings are sequences of UTF-16 code units and may hold lone surrogates, so every string
//! crosses as a `serde_json::Value` (plain string, or a `$utf16` marker) and the port works on
//! code units wherever the original's regexes do (no `u` flag: they match code units).

#![forbid(unsafe_code)]

use crate::js;
use serde_json::Value;
use std::sync::LazyLock;

const SHORT_LINK_LABEL_MAX: usize = 40;
const SHORT_LINK_PATH_MIN: usize = 12;

/// Control and format characters a decoded path could use to disguise itself.
static HIDDEN_PATH_CHARACTERS: LazyLock<regex::Regex> = LazyLock::new(|| {
    // INFALLIBLE: a constant pattern the regex crate accepts.
    regex::Regex::new(r"[\p{Cc}\p{Cf}]").expect("valid pattern")
});

fn units_of(value: &Value) -> Result<Vec<u16>, String> {
    js::string_units(value).ok_or_else(|| "TypeError: expected a string".to_string())
}

/// JS `WhiteSpace` and `LineTerminator`: what `\s` and `String.prototype.trim` use.
fn is_js_space(u: u16) -> bool {
    (0x09..=0x0D).contains(&u)
        || (0x2000..=0x200A).contains(&u)
        || [
            0x20, 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF,
        ]
        .contains(&u)
}

fn js_trim(units: &[u16]) -> &[u16] {
    let start = units
        .iter()
        .position(|&u| !is_js_space(u))
        .unwrap_or(units.len());
    let end = units
        .iter()
        .rposition(|&u| !is_js_space(u))
        .map_or(start, |i| i + 1);
    &units[start..end.max(start)]
}

fn ascii_lower(u: u16) -> u16 {
    if (u16::from(b'A')..=u16::from(b'Z')).contains(&u) {
        u + 32
    } else {
        u
    }
}

/// Whether `units` starts with the ASCII `prefix`, ignoring ASCII case (a regex `i` flag
/// without `u` maps no other character onto ASCII).
fn starts_with_ci(units: &[u16], prefix: &str) -> bool {
    units.len() >= prefix.len()
        && prefix
            .bytes()
            .zip(units)
            .all(|(p, &u)| ascii_lower(u) == u16::from(p))
}

/// JS `toLowerCase` on code units: lone surrogates stay, everything else lowercases as Unicode
/// does (final sigma included), so the string is split only at lone surrogates.
fn js_to_lower(units: &[u16]) -> Vec<u16> {
    let mut out = Vec::with_capacity(units.len());
    let mut run = String::new();
    let flush = |run: &mut String, out: &mut Vec<u16>| {
        out.extend(run.to_lowercase().encode_utf16());
        run.clear();
    };
    for item in char::decode_utf16(units.iter().copied()) {
        match item {
            Ok(c) => run.push(c),
            Err(e) => {
                flush(&mut run, &mut out);
                out.push(e.unpaired_surrogate());
            }
        }
    }
    flush(&mut run, &mut out);
    out
}

/// `comparableUrl` from link-label.ts.
fn comparable_url(units: &[u16]) -> Vec<u16> {
    let mut v = js_trim(units);
    if starts_with_ci(v, "http://") {
        v = &v[7..];
    } else if starts_with_ci(v, "https://") {
        v = &v[8..];
    }
    if v.last() == Some(&u16::from(b'/')) {
        v = &v[..v.len() - 1];
    }
    js_to_lower(v)
}

fn hex_value(u: u16) -> Option<u32> {
    char::from_u32(u32::from(u)).and_then(|c| c.to_digit(16))
}

/// JS `decodeURI`, or `None` where it throws a `URIError`.
fn decode_uri(units: &[u16]) -> Option<Vec<u16>> {
    const RESERVED: &[u8] = b";/?:@&=+$,#";
    let byte_at = |k: usize| -> Option<u8> {
        if units.get(k) != Some(&u16::from(b'%')) {
            return None;
        }
        let hi = hex_value(*units.get(k + 1)?)?;
        let lo = hex_value(*units.get(k + 2)?)?;
        u8::try_from(hi * 16 + lo).ok()
    };
    let mut out = Vec::with_capacity(units.len());
    let mut k = 0;
    while k < units.len() {
        if units[k] != u16::from(b'%') {
            out.push(units[k]);
            k += 1;
            continue;
        }
        let start = k;
        let b = byte_at(k)?;
        k += 3;
        if b < 0x80 {
            if RESERVED.contains(&b) {
                out.extend_from_slice(&units[start..k]);
            } else {
                out.push(u16::from(b));
            }
            continue;
        }
        let n = match b {
            0xC0..=0xDF => 2,
            0xE0..=0xEF => 3,
            0xF0..=0xF7 => 4,
            _ => return None,
        };
        let mut bytes = vec![b];
        for _ in 1..n {
            let c = byte_at(k)?;
            if c & 0xC0 != 0x80 {
                return None;
            }
            bytes.push(c);
            k += 3;
        }
        // Overlong forms, surrogates and points past U+10FFFF are not UTF-8: decodeURI throws.
        let s = std::str::from_utf8(&bytes).ok()?;
        out.extend(s.encode_utf16());
    }
    Some(out)
}

fn decoded_url(units: &[u16]) -> Vec<u16> {
    decode_uri(units).unwrap_or_else(|| units.to_vec())
}

/// `new URL(href)` for http and https only: (`host`, `pathname`).
fn http_url(href: &[u16]) -> Option<(String, String)> {
    // The URL parser reads a USVString: lone surrogates become U+FFFD.
    let href = String::from_utf16_lossy(href);
    let url = url::Url::parse(&href).ok()?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return None;
    }
    let mut host = url.host_str().unwrap_or_default().to_string();
    if let Some(port) = url.port() {
        host.push(':');
        host.push_str(&port.to_string());
    }
    Some((host, url.path().to_string()))
}

/// Port of `linkLabel` (`packages/contracts/src/text/link-label.ts:41`).
pub fn link_label(text: Value, href: Value) -> Result<Value, String> {
    let text_units = units_of(&text)?;
    let href_units = units_of(&href)?;
    let url = http_url(&href_units);
    let label = comparable_url(&text_units);
    let Some((host, pathname)) = url else {
        return Ok(js::utf16_string(&text_units));
    };
    if label != comparable_url(&href_units) && label != comparable_url(&decoded_url(&href_units)) {
        return Ok(js::utf16_string(&text_units));
    }
    let host = match host.get(..4) {
        Some(prefix) if prefix.eq_ignore_ascii_case("www.") => host[4..].to_string(),
        _ => host,
    };
    let trimmed = pathname.trim_end_matches('/');
    let decoded = String::from_utf16_lossy(&decoded_url(&crate::utf16::units(trimmed)));
    let path: Vec<u16> = HIDDEN_PATH_CHARACTERS
        .replace_all(&decoded, "")
        .encode_utf16()
        .collect();
    let host_units = crate::utf16::units(&host);
    let room = SHORT_LINK_LABEL_MAX
        .saturating_sub(host_units.len())
        .max(SHORT_LINK_PATH_MIN);
    let mut out = host_units;
    if path.len() <= room {
        out.extend_from_slice(&path);
        return Ok(js::utf16_string(&out));
    }
    let mut end = room - 1;
    let before = path[end - 1];
    let after = path[end];
    if (0xD800..=0xDBFF).contains(&before) && (0xDC00..=0xDFFF).contains(&after) {
        end -= 1;
    }
    out.extend_from_slice(&path[..end]);
    out.push(0x2026);
    Ok(js::utf16_string(&out))
}

/// JS `\s` (WhiteSpace and LineTerminator), for use inside a character class.
const S: &str =
    r"\t-\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";

fn re(pattern: &str) -> regex::Regex {
    // INFALLIBLE: the patterns are constants the regex crate accepts.
    regex::Regex::new(&pattern.replace("S", S)).expect("valid pattern")
}

static BR: LazyLock<regex::Regex> = LazyLock::new(|| re(r"^(?i-u:<br)[S/>]"));
static IMG_START: LazyLock<regex::Regex> = LazyLock::new(|| re(r"^(?i-u:<img)[S/>]"));
static IMG: LazyLock<regex::Regex> =
    LazyLock::new(|| re(r#"^(?i-u:<img)((?:[^"'<>]|"[^"]*"|'[^']*')*)>"#));
static ATTRIBUTE: LazyLock<regex::Regex> =
    LazyLock::new(|| re(r#"[S]([^S"'<>/=]+)(?:[S]*=[S]*(?:"([^"]*)"|'([^']*)'|([^S"'=<>`]+)))?"#));
static ENTITY: LazyLock<regex::Regex> =
    LazyLock::new(|| re(r"&(#(?:[xX][0-9a-fA-F]+|[0-9]+)|(?i-u:amp|apos|gt|lt|nbsp|quot));"));

/// A JS string for the regexes: lone surrogates read as U+FFFD, one code unit each, so UTF-16
/// offsets of a match index the original code units. The patterns give U+FFFD no meaning.
struct JsText {
    units: Vec<u16>,
    text: String,
}

impl JsText {
    fn new(units: Vec<u16>) -> Self {
        let text = String::from_utf16_lossy(&units);
        Self { units, text }
    }

    fn units_at(&self, m: regex::Match<'_>) -> &[u16] {
        let start = crate::utf16::utf16_offset(&self.text, m.start());
        &self.units[start..start + m.as_str().encode_utf16().count()]
    }
}

/// Port of `droppedTableHtmlText` (`packages/contracts/src/text/markdown-text.ts:8`).
pub fn dropped_table_html_text(html: Value) -> Result<Option<Value>, String> {
    let html = JsText::new(units_of(&html)?);
    if BR.is_match(&html.text) {
        return Ok(Some(Value::String(" ".into())));
    }
    if !IMG_START.is_match(&html.text) {
        return Ok(None);
    }
    let Some(image) = IMG.captures(&html.text).and_then(|c| c.get(1)) else {
        return Ok(None);
    };
    let attributes = JsText::new(html.units_at(image).to_vec());
    for attribute in ATTRIBUTE.captures_iter(&attributes.text) {
        if attribute[1].len() == 3 && attribute[1].eq_ignore_ascii_case("alt") {
            let value = (2..=4).find_map(|i| attribute.get(i));
            let value = value.map_or(&[][..], |m| attributes.units_at(m));
            return Ok(Some(js::utf16_string(&decode_entities(value.to_vec()))));
        }
    }
    Ok(None)
}

fn entity(code: &str) -> u16 {
    match code.to_ascii_lowercase().as_str() {
        "amp" => u16::from(b'&'),
        "apos" => u16::from(b'\''),
        "gt" => u16::from(b'>'),
        "lt" => u16::from(b'<'),
        "quot" => u16::from(b'"'),
        _ => 0xA0,
    }
}

fn decode_entities(units: Vec<u16>) -> Vec<u16> {
    let value = JsText::new(units);
    let mut out = Vec::with_capacity(value.units.len());
    let mut last = 0;
    for caps in ENTITY.captures_iter(&value.text) {
        let (Some(whole), Some(code)) = (caps.get(0), caps.get(1)) else {
            continue;
        };
        let start = crate::utf16::utf16_offset(&value.text, whole.start());
        out.extend_from_slice(&value.units[last..start]);
        last = start + whole.as_str().len();
        let code = code.as_str();
        let Some(number) = code.strip_prefix('#') else {
            out.push(entity(code));
            continue;
        };
        let (digits, radix) = match number.strip_prefix(['x', 'X']) {
            Some(hex) => (hex, 16),
            None => (number, 10),
        };
        // Past U+10FFFF every point decodes the same, so the value saturates there.
        let point = digits
            .chars()
            .filter_map(|c| c.to_digit(radix))
            .fold(0u32, |acc, d| {
                acc.saturating_mul(radix).saturating_add(d).min(0x11_0000)
            });
        // Like HTML, zero, surrogates and points past U+10FFFF decode to U+FFFD.
        let c = char::from_u32(point)
            .filter(|_| point != 0)
            .unwrap_or('\u{FFFD}');
        out.extend(c.encode_utf16(&mut [0u16; 2]).iter());
    }
    out.extend_from_slice(&value.units[last..]);
    out
}

/// Port of `decodeHtmlEntities` (`packages/contracts/src/text/markdown-text.ts:24`).
pub fn decode_html_entities(value: Value) -> Result<Value, String> {
    Ok(js::utf16_string(&decode_entities(units_of(&value)?)))
}

/// Port of `trimEndChars` (`packages/contracts/src/text/trim-chars.ts:5`).
pub fn trim_end_chars(text: Value, chars: Value) -> Result<Value, String> {
    let text = units_of(&text)?;
    let chars = units_of(&chars)?;
    let mut end = text.len();
    while end > 0 && chars.contains(&text[end - 1]) {
        end -= 1;
    }
    Ok(js::utf16_string(&text[..end]))
}

/// Port of `trimStartChars` (`packages/contracts/src/text/trim-chars.ts:12`).
pub fn trim_start_chars(text: Value, chars: Value) -> Result<Value, String> {
    let text = units_of(&text)?;
    let chars = units_of(&chars)?;
    let mut start = 0;
    while start < text.len() && chars.contains(&text[start]) {
        start += 1;
    }
    Ok(js::utf16_string(&text[start..]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_like_js() {
        let d = |s: &str| decode_uri(&crate::utf16::units(s)).map(|u| String::from_utf16_lossy(&u));
        assert_eq!(d("caf%C3%A9").as_deref(), Some("café"));
        assert_eq!(d("a%2Fb").as_deref(), Some("a%2Fb"));
        assert_eq!(d("%E0%A4"), None);
        let e = decode_html_entities(Value::from("&AMP;&#x41;&#0;")).ok();
        assert_eq!(e, Some(Value::from("&A\u{FFFD}")));
    }
}
