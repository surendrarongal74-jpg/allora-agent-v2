//! The Rust port of `packages/chat-ui/src/mermaid.ts`.
//!
//! Replace each `unimplemented!` with the port of the source function. Return `Err` where
//! the source throws or raises: the caller gets an error there too. After changing a
//! signature, run `rust-anything refresh` to regenerate the bindings. `rust-anything diff` checks
//! behavior against what the source recorded.

#![forbid(unsafe_code)]

use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};
use regex::Regex;
use serde_json::{Value, json};
use std::sync::LazyLock;

/// JS `\s` (and what `trim` strips): WhiteSpace with U+FEFF, and LineTerminator; not U+0085.
const JS_SPACE: &str = r"[\t\n\x0B\x0C\r \u{A0}\u{1680}\u{2000}-\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}]";

fn re(pattern: &str) -> Regex {
    // INFALLIBLE: every pattern is a constant of this file, checked by the tests.
    Regex::new(&pattern.replace(r"\s", JS_SPACE)).expect("valid pattern")
}

static SPACES: LazyLock<Regex> = LazyLock::new(|| re(r"\s+"));
static SVG_OPEN: LazyLock<Regex> = LazyLock::new(|| re(r"<svg(?-u:\b)[^>]*>"));
static VIEW_BOX: LazyLock<Regex> = LazyLock::new(|| re(r#"\sviewBox="([^"]+)""#));
static VIEW_BOX_SEP: LazyLock<Regex> = LazyLock::new(|| re(r"[\s,]+"));
static SIZE_ATTR: LazyLock<Regex> = LazyLock::new(|| re(r#"\s(width|height)="[^"]*""#));
static MAX_WIDTH: LazyLock<Regex> = LazyLock::new(|| re(r#"max-width:\s*[^;"]+;?\s*"#));
static TITLE: LazyLock<Regex> = LazyLock::new(|| re(r"<title(?-u:\b)[^>]*>([^<]*)</title>"));
static ENTITY: LazyLock<Regex> = LazyLock::new(|| re(r"&(?:amp|lt|gt|quot|#39);"));

/// What `encodeURIComponent` leaves as it is: letters, digits and `-_.!~*'()`.
const URI_COMPONENT: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'!')
    .remove(b'~')
    .remove(b'*')
    .remove(b'\'')
    .remove(b'(')
    .remove(b')');

const CHAT_DIAGRAM_FONT: &str = r#"ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif"#;

fn js_trim(s: &str) -> &str {
    let space = |c: char| SPACES.is_match(c.encode_utf8(&mut [0; 4]));
    s.trim_matches(space)
}

/// JS `Number(text)` for a string with no surrounding space: decimal, `0x`/`0o`/`0b`
/// integers, `Infinity`; anything else is NaN, and `""` is 0.
fn js_number(text: &str) -> f64 {
    static DECIMAL: LazyLock<Regex> =
        LazyLock::new(|| re(r"^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$"));
    let radix = |digits: &str, radix: u32| {
        let valid = !digits.is_empty() && digits.chars().all(|c| c.is_digit(radix));
        if !valid {
            return f64::NAN;
        }
        digits.chars().fold(0.0, |n, c| {
            n * f64::from(radix) + f64::from(c.to_digit(radix).unwrap_or(0))
        })
    };
    match text.get(..2).map(str::to_ascii_lowercase).as_deref() {
        _ if text.is_empty() => 0.0,
        Some("0x") => radix(&text[2..], 16),
        Some("0o") => radix(&text[2..], 8),
        Some("0b") => radix(&text[2..], 2),
        _ => match text.trim_start_matches(['+', '-']) {
            "Infinity" if text.len() <= 9 => {
                if text.starts_with('-') {
                    f64::NEG_INFINITY
                } else {
                    f64::INFINITY
                }
            }
            _ if DECIMAL.is_match(text) => text.parse().unwrap_or(f64::NAN),
            _ => f64::NAN,
        },
    }
}

/// Port of `isMermaidFence` (`packages/chat-ui/src/mermaid.ts:4`).
pub fn is_mermaid_fence(info: Option<String>) -> Result<bool, String> {
    let info = info.unwrap_or_default();
    let first = SPACES.split(js_trim(&info)).next().unwrap_or_default();
    Ok(first.to_lowercase() == "mermaid")
}

/// Port of `mermaidSvgImage` (`packages/chat-ui/src/mermaid.ts:21`).
pub fn mermaid_svg_image(svg: String) -> Result<Option<serde_json::Value>, String> {
    let Some(open) = SVG_OPEN.find(&svg).map(|m| m.as_str()) else {
        return Ok(None);
    };
    let view_box: Vec<&str> = VIEW_BOX
        .captures(open)
        .and_then(|c| c.get(1))
        .map(|m| VIEW_BOX_SEP.split(js_trim(m.as_str())).collect())
        .unwrap_or_default();
    let width = view_box.get(2).map_or(f64::NAN, |t| js_number(t));
    let height = view_box.get(3).map_or(f64::NAN, |t| js_number(t));
    if !(width > 0.0 && height > 0.0) {
        return Ok(None);
    }
    let sized = SIZE_ATTR.replace_all(open, "");
    let sized = MAX_WIDTH.replace(&sized, "");
    let (w, h) = (
        crate::js::number_to_string(width),
        crate::js::number_to_string(height),
    );
    let sized = format!("<svg width=\"{w}\" height=\"{h}\"{}", &sized[4..]);
    let title = TITLE
        .captures(&svg)
        .and_then(|c| c.get(1))
        .map(|m| js_trim(m.as_str()));
    let alt = match title {
        Some(t) if !t.is_empty() => ENTITY
            .replace_all(t, |c: &regex::Captures| match &c[0] {
                "&amp;" => "&",
                "&lt;" => "<",
                "&gt;" => ">",
                "&quot;" => "\"",
                _ => "'",
            })
            .into_owned(),
        _ => "Diagram".to_owned(),
    };
    let replaced = svg.replacen(open, &sized, 1);
    Ok(Some(json!({
        "src": format!("data:image/svg+xml;charset=utf-8,{}", utf8_percent_encode(&replaced, URI_COMPONENT)),
        "width": crate::js::number(width.ceil()),
        "height": crate::js::number(height.ceil()),
        "alt": alt,
    })))
}

/// `value[key]` as JS reads it off a palette or an options value: only an object has these keys.
fn get(value: &Value, key: &str) -> Value {
    value
        .as_object()
        .and_then(|o| o.get(key))
        .cloned()
        .unwrap_or_else(crate::js::undefined)
}

/// Port of `chatMermaidConfig` (`packages/chat-ui/src/mermaid.ts:83`).
pub fn chat_mermaid_config(
    palette: serde_json::Value,
    appearance: String,
    arg2: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let read = |value: &Value, key: &str| match value {
        Value::Null => Err(format!(
            "TypeError: Cannot read properties of null (reading '{key}')"
        )),
        v if crate::js::is_undefined(v) => Err(format!(
            "TypeError: Cannot read properties of undefined (reading '{key}')"
        )),
        v => Ok(get(v, key)),
    };
    let options = if crate::js::is_undefined(&arg2) {
        json!({})
    } else {
        arg2
    };
    let font_family = Some(read(&options, "fontFamily")?)
        .filter(|f| !crate::js::is_undefined(f))
        .unwrap_or_else(|| json!(CHAT_DIAGRAM_FONT));
    let surface = match read(&options, "surface")? {
        s if crate::js::is_undefined(&s) => read(&palette, "card")?,
        s => s,
    };
    let line = read(&palette, "mutedForeground")?;
    let dark = appearance == "dark";
    let p = |key: &str| get(&palette, key);
    let (fg, accent, secondary) = (p("foreground"), p("accent"), p("secondary"));
    let (dark_v, size, muted) = (json!(dark), json!("14px"), p("muted"));
    let (error_bkg, error_text) = (p("destructiveFill"), p("destructiveForeground"));
    let theme_variables: serde_json::Map<String, Value> = [
        ("darkMode", &dark_v),
        ("fontFamily", &font_family),
        ("fontSize", &size),
        ("background", &surface),
        ("textColor", &fg),
        ("lineColor", &line),
        ("primaryColor", &accent),
        ("primaryTextColor", &fg),
        ("primaryBorderColor", &line),
        ("secondaryColor", &secondary),
        ("secondaryTextColor", &fg),
        ("secondaryBorderColor", &line),
        ("tertiaryColor", &secondary),
        ("tertiaryTextColor", &fg),
        ("tertiaryBorderColor", &line),
        ("mainBkg", &accent),
        ("nodeBorder", &line),
        ("nodeTextColor", &fg),
        ("clusterBkg", &muted),
        ("clusterBorder", &line),
        ("titleColor", &fg),
        ("edgeLabelBackground", &surface),
        ("noteBkgColor", &secondary),
        ("noteTextColor", &fg),
        ("noteBorderColor", &line),
        ("actorBkg", &accent),
        ("actorBorder", &line),
        ("actorTextColor", &fg),
        ("actorLineColor", &line),
        ("signalColor", &fg),
        ("signalTextColor", &fg),
        ("labelBoxBkgColor", &accent),
        ("labelBoxBorderColor", &line),
        ("labelTextColor", &fg),
        ("loopTextColor", &fg),
        ("activationBkgColor", &secondary),
        ("activationBorderColor", &line),
        ("sequenceNumberColor", &surface),
        ("errorBkgColor", &error_bkg),
        ("errorTextColor", &error_text),
    ]
    .into_iter()
    .map(|(k, v): (&str, &Value)| (k.to_owned(), v.clone()))
    .collect();
    Ok(json!({
        "startOnLoad": false,
        "securityLevel": "strict",
        "secure": [
            "secure", "securityLevel", "startOnLoad", "maxTextSize", "suppressErrorRendering",
            "maxEdges", "htmlLabels", "themeCSS", "fontFamily", "altFontFamily",
        ],
        "suppressErrorRendering": true,
        "htmlLabels": false,
        "flowchart": { "htmlLabels": false },
        "theme": "base",
        "darkMode": dark,
        "fontFamily": font_family,
        "themeVariables": theme_variables,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fences() {
        assert_eq!(
            is_mermaid_fence(Some("  Mermaid title=\"x\"".into())),
            Ok(true)
        );
        assert_eq!(is_mermaid_fence(Some("\u{85}mermaid".into())), Ok(false));
        assert_eq!(is_mermaid_fence(None), Ok(false));
    }

    #[test]
    fn numbers_read_as_js_number() {
        assert_eq!(js_number("0x10"), 16.0);
        assert_eq!(js_number(".5"), 0.5);
        assert_eq!(js_number("-Infinity"), f64::NEG_INFINITY);
        assert!(js_number("inf").is_nan() && js_number("1_0").is_nan() && js_number("0x").is_nan());
    }

    #[test]
    fn svg_gets_its_view_box_size() {
        let svg = r#"<svg width="100%" style="max-width: 3px;" viewBox="0 0 2.5 4"><title>A &amp; B</title></svg>"#;
        let image = mermaid_svg_image(svg.into())
            .ok()
            .flatten()
            .unwrap_or_default();
        assert_eq!(image["width"], json!(3));
        assert_eq!(image["alt"], json!("A & B"));
        let src = "data:image/svg+xml;charset=utf-8,%3Csvg%20width%3D%222.5%22%20height%3D%224%22%20style%3D%22%22";
        assert!(image["src"].as_str().is_some_and(|s| s.starts_with(src)));
        assert_eq!(
            mermaid_svg_image("<svg viewBox=\"0 0 0 1\">".into()),
            Ok(None)
        );
    }

    #[test]
    fn null_options_throw() {
        let err = chat_mermaid_config(json!({}), "dark".into(), Value::Null);
        assert_eq!(
            err,
            Err("TypeError: Cannot read properties of null (reading 'fontFamily')".into())
        );
    }
}
