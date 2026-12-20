//! The Rust port of `packages/contracts/src/text/`.
//!
//! Strings are worked on as UTF-16 code units wherever the original indexes or slices them, so
//! lengths, truncation and trimming match JavaScript exactly.

#![forbid(unsafe_code)]

use std::sync::LazyLock;

use regex::Regex;
use serde_json::Value;

const SHORT_LINK_LABEL_MAX: usize = 40;
const SHORT_LINK_PATH_MIN: usize = 12;

/// `[\p{Cc}\p{Cf}]` with the `u` flag: control and format characters.
static HIDDEN_PATH_CHARACTERS: LazyLock<Regex> =
    // INFALLIBLE: a constant pattern that compiles.
    LazyLock::new(|| Regex::new(r"[\p{Cc}\p{Cf}]").expect("valid pattern"));

/// JS `\s` (WhiteSpace and LineTerminator), which differs from Rust's `char::is_whitespace`:
/// it includes U+FEFF and leaves out U+0085.
fn is_js_space(c: char) -> bool {
    ('\u{2000}'..='\u{200A}').contains(&c)
        || "\t\n\u{B}\u{C}\r \u{A0}\u{1680}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}"
            .contains(c)
}

/// `String.prototype.trim`.
fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

/// Strips an ASCII-case-insensitive prefix, as `/^prefix/i` without the `u` flag does.
fn strip_prefix_ascii_ci<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    let head = s.get(..prefix.len())?;
    head.eq_ignore_ascii_case(prefix)
        .then(|| &s[prefix.len()..])
}

/// Port of `httpUrl`: the URL when `href` parses as an absolute http(s) URL.
fn http_url(href: &str) -> Option<url::Url> {
    let url = url::Url::parse(href).ok()?;
    matches!(url.scheme(), "http" | "https").then_some(url)
}

fn hex_value(b: u8) -> Option<u8> {
    (b as char).to_digit(16).map(|d| d as u8)
}

/// `decodeURI`: decodes escapes except those of the reserved set `;/?:@&=+$,#`. `None` where
/// the original throws `URIError`.
fn decode_uri(value: &str) -> Option<String> {
    const RESERVED: &[u8] = b";/?:@&=+$,#";
    let bytes = value.as_bytes();
    let mut out = String::with_capacity(value.len());
    let mut i = 0;
    let escaped_byte = |at: usize| -> Option<u8> {
        if bytes.get(at) != Some(&b'%') {
            return None;
        }
        let hi = hex_value(*bytes.get(at + 1)?)?;
        let lo = hex_value(*bytes.get(at + 2)?)?;
        Some(hi << 4 | lo)
    };
    while i < bytes.len() {
        if bytes[i] != b'%' {
            let ch_len = value[i..].chars().next().map_or(1, char::len_utf8);
            out.push_str(&value[i..i + ch_len]);
            i += ch_len;
            continue;
        }
        let first = escaped_byte(i)?;
        if first < 0x80 {
            if RESERVED.contains(&first) {
                out.push_str(&value[i..i + 3]);
            } else {
                out.push(first as char);
            }
            i += 3;
            continue;
        }
        let n = first.leading_ones() as usize;
        if !(2..=4).contains(&n) {
            return None;
        }
        let mut octets = vec![first];
        for k in 1..n {
            let b = escaped_byte(i + 3 * k)?;
            if b & 0xC0 != 0x80 {
                return None;
            }
            octets.push(b);
        }
        out.push_str(std::str::from_utf8(&octets).ok()?);
        i += 3 * n;
    }
    Some(out)
}

fn decoded_url(value: &str) -> String {
    decode_uri(value).unwrap_or_else(|| value.to_string())
}

fn comparable_url(value: &str) -> String {
    let trimmed = js_trim(value);
    let rest = strip_prefix_ascii_ci(trimmed, "http://")
        .or_else(|| strip_prefix_ascii_ci(trimmed, "https://"))
        .unwrap_or(trimmed);
    rest.strip_suffix('/').unwrap_or(rest).to_lowercase()
}

/// Port of `linkLabel` (`packages/contracts/src/text/link-label.ts:41`).
pub fn link_label(text: String, href: String) -> Result<String, String> {
    let Some(url) = http_url(&href) else {
        return Ok(text);
    };
    let label = comparable_url(&text);
    if label != comparable_url(&href) && label != comparable_url(&decoded_url(&href)) {
        return Ok(text);
    }
    let full_host = match (url.host_str(), url.port()) {
        (Some(host), Some(port)) => format!("{host}:{port}"),
        (Some(host), None) => host.to_string(),
        (None, _) => String::new(),
    };
    let host = strip_prefix_ascii_ci(&full_host, "www.").unwrap_or(&full_host);
    let pathname = url.path().trim_end_matches('/');
    let path = HIDDEN_PATH_CHARACTERS
        .replace_all(&decoded_url(pathname), "")
        .into_owned();
    let units: Vec<u16> = path.encode_utf16().collect();
    let host_len = host.encode_utf16().count();
    let room = SHORT_LINK_LABEL_MAX
        .saturating_sub(host_len)
        .max(SHORT_LINK_PATH_MIN);
    if units.len() <= room {
        return Ok(format!("{host}{path}"));
    }
    let mut end = room - 1;
    let before = units[end - 1];
    let after = units[end];
    if (0xD800..=0xDBFF).contains(&before) && (0xDC00..=0xDFFF).contains(&after) {
        end -= 1;
    }
    // The check above keeps a pair whole, so the prefix is valid UTF-16.
    let head = String::from_utf16_lossy(&units[..end]);
    Ok(format!("{host}{head}…"))
}

const JS_SPACE_CLASS: &str = r"\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";

/// A JS regex source with `\s` spelled out as JS's class (it differs from Rust's).
fn js_regex(pattern: &str) -> Regex {
    // INFALLIBLE: the patterns below are constants that compile.
    Regex::new(&pattern.replace("SP", JS_SPACE_CLASS)).expect("valid pattern")
}

static BREAK: LazyLock<Regex> = LazyLock::new(|| js_regex(r"^(?i-u:<br)[SP/>]"));
static IMAGE: LazyLock<Regex> =
    LazyLock::new(|| js_regex(r#"^(?i-u:<img)((?:[SP/](?:[^"'<>]|"[^"]*"|'[^']*')*)?)>"#));
static ATTRIBUTE: LazyLock<Regex> = LazyLock::new(|| {
    js_regex(r#"[SP]([^SP"'<>/=]+)(?:[SP]*=[SP]*(?:"([^"]*)"|'([^']*)'|([^SP"'=<>`]+)))?"#)
});
static ENTITY: LazyLock<Regex> =
    LazyLock::new(|| js_regex(r"&(?i-u:(#(?:x[0-9a-f]+|[0-9]+)|amp|apos|gt|lt|nbsp|quot));"));

/// Port of `droppedTableHtmlText` (`packages/contracts/src/text/markdown-text.ts:8`).
pub fn dropped_table_html_text(html: String) -> Result<Option<String>, String> {
    if BREAK.is_match(&html) {
        return Ok(Some(" ".to_string()));
    }
    let Some(image) = IMAGE.captures(&html) else {
        return Ok(None);
    };
    for attribute in ATTRIBUTE.captures_iter(&image[1]) {
        if attribute[1].to_lowercase() == "alt" {
            let value = (2..=4)
                .find_map(|i| attribute.get(i))
                .map_or("", |m| m.as_str());
            return Ok(Some(decode_entities(value)));
        }
    }
    Ok(None)
}

/// `Number.parseInt(digits, radix)` for a run of valid digits, saturating past U+10FFFF: only
/// whether the point is zero, a surrogate or out of range matters past that.
fn code_point(digits: &str, radix: u32) -> u64 {
    digits.chars().fold(0u64, |acc, c| {
        let d = u64::from(c.to_digit(radix).unwrap_or(0));
        (acc * u64::from(radix) + d).min(0x11_0000)
    })
}

fn decode_entities(value: &str) -> String {
    ENTITY
        .replace_all(value, |caps: &regex::Captures| {
            let code = caps[1].to_ascii_lowercase();
            let Some(number) = code.strip_prefix('#') else {
                // ENTITY matches only these names; the last arm is `quot`.
                return match code.as_str() {
                    "amp" => "&",
                    "apos" => "'",
                    "gt" => ">",
                    "lt" => "<",
                    "nbsp" => "\u{a0}",
                    _ => "\"",
                }
                .to_string();
            };
            let point = match number.strip_prefix('x') {
                Some(hex) => code_point(hex, 16),
                None => code_point(number, 10),
            };
            let decoded = u32::try_from(point)
                .ok()
                .filter(|&p| p != 0)
                .and_then(char::from_u32);
            decoded.unwrap_or('\u{FFFD}').to_string()
        })
        .into_owned()
}

/// Port of `decodeHtmlEntities` (`packages/contracts/src/text/markdown-text.ts:24`).
pub fn decode_html_entities(value: String) -> Result<String, String> {
    Ok(decode_entities(&value))
}

/// A JS string from UTF-16 code units: a plain string, or the `$utf16` marker when trimming
/// left a lone surrogate.
fn js_string(units: &[u16]) -> Value {
    match String::from_utf16(units) {
        Ok(s) => Value::String(s),
        Err(_) => serde_json::json!({ "$utf16": units }),
    }
}

/// Port of `trimEndChars` (`packages/contracts/src/text/trim-chars.ts:5`).
pub fn trim_end_chars(text: String, chars: String) -> Result<Value, String> {
    let units: Vec<u16> = text.encode_utf16().collect();
    let set: Vec<u16> = chars.encode_utf16().collect();
    let mut end = units.len();
    while end > 0 && set.contains(&units[end - 1]) {
        end -= 1;
    }
    Ok(js_string(&units[..end]))
}

/// Port of `trimStartChars` (`packages/contracts/src/text/trim-chars.ts:12`).
pub fn trim_start_chars(text: String, chars: String) -> Result<Value, String> {
    let units: Vec<u16> = text.encode_utf16().collect();
    let set: Vec<u16> = chars.encode_utf16().collect();
    let mut start = 0;
    while start < units.len() && set.contains(&units[start]) {
        start += 1;
    }
    Ok(js_string(&units[start..]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ports_the_examples() {
        let label = |t: &str| link_label(t.into(), t.into()).unwrap();
        assert_eq!(
            label("https://example.com/caf%C3%A9#menu"),
            "example.com/café"
        );
        assert_eq!(label("https://аpple.com/login"), "xn--pple-43d.com/login");
        assert_eq!(decode_uri("a%2Fb%C3%A9").as_deref(), Some("a%2Fbé"));
        assert_eq!(decode_uri("%ED%A0%80"), None);
        let alt = |h: &str| dropped_table_html_text(h.into()).unwrap();
        assert_eq!(
            alt("<IMG SRC=x ALT = 'a &amp; b' />").as_deref(),
            Some("a & b")
        );
        assert_eq!(alt("<img-custom alt=x>"), None);
        assert_eq!(
            alt(r#"<img alt="&#0;&#x110000;">"#).as_deref(),
            Some("\u{FFFD}\u{FFFD}")
        );
        let lone = trim_end_chars("\u{1F600}".into(), "\u{10600}".into()).unwrap();
        assert_eq!(lone, serde_json::json!({"$utf16": [0xD83D]}));
    }
}
