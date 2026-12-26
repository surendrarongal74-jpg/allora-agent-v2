//! JS bindings for `packages/contracts/src/text/`: generated from the signatures in `port.rs` by rust-anything.
//! Regenerate with `rust-anything refresh` after changing them.

use napi_derive::napi;

pub mod js;
pub mod port;
pub mod wire;

#[allow(unused_imports)]
use serde_json::Value;

/// mimalloc: faster than the system allocator per call, and batches on all cores do not
/// serialize on it.
#[cfg(feature = "global-allocator")]
#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

pub mod utf16;

fn panic_message(payload: &(dyn std::any::Any + Send)) -> String {
    payload
        .downcast_ref::<&str>()
        .map(|s| (*s).to_string())
        .or_else(|| payload.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "unknown panic".into())
}

#[allow(dead_code)]
fn run<T>(f: impl FnOnce() -> Result<T, String>) -> napi::Result<T> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(result) => result.map_err(napi::Error::from_reason),
        Err(payload) => Err(napi::Error::from_reason(format!(
            "Rust panic: {}",
            panic_message(&*payload)
        ))),
    }
}

/// `linkLabel`.
#[napi(js_name = "linkLabel")]
pub fn link_label(text: String, href: String) -> napi::Result<String> {
    crate::run(move || {
        let text = crate::js::from_json(&text)?;
        let href = crate::js::from_json(&href)?;
        let out = port::link_label(text, href)?;
        crate::js::to_json(&out)
    })
}

/// `droppedTableHtmlText`.
#[napi(js_name = "droppedTableHtmlText")]
pub fn dropped_table_html_text(html: String) -> napi::Result<String> {
    crate::run(move || {
        let html = crate::js::from_json(&html)?;
        let out = port::dropped_table_html_text(html)?;
        crate::js::to_json(&out)
    })
}

/// `decodeHtmlEntities`.
#[napi(js_name = "decodeHtmlEntities")]
pub fn decode_html_entities(value: String) -> napi::Result<String> {
    crate::run(move || {
        let value = crate::js::from_json(&value)?;
        let out = port::decode_html_entities(value)?;
        crate::js::to_json(&out)
    })
}

/// `trimEndChars`.
#[napi(js_name = "trimEndChars")]
pub fn trim_end_chars(text: String, chars: String) -> napi::Result<String> {
    crate::run(move || {
        let text = crate::js::from_json(&text)?;
        let chars = crate::js::from_json(&chars)?;
        let out = port::trim_end_chars(text, chars)?;
        crate::js::to_json(&out)
    })
}

/// `trimStartChars`.
#[napi(js_name = "trimStartChars")]
pub fn trim_start_chars(text: String, chars: String) -> napi::Result<String> {
    crate::run(move || {
        let text = crate::js::from_json(&text)?;
        let chars = crate::js::from_json(&chars)?;
        let out = port::trim_start_chars(text, chars)?;
        crate::js::to_json(&out)
    })
}

// ---- the binary wire ------------------------------------------------------------------------

type WireBuffers = (
    napi::bindgen_prelude::Uint8Array,
    napi::bindgen_prelude::Uint8Array,
    napi::bindgen_prelude::Uint32Array,
);

thread_local! {
    static WIRE: std::cell::RefCell<Option<WireBuffers>> = const { std::cell::RefCell::new(None) };
    static PENDING: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
    static SCRATCH: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Registers the argument, result and argument-length buffers `index.cjs` uses.
#[napi(js_name = "rustAnythingWireInit")]
pub fn rust_anything_wire_init(
    input: napi::bindgen_prelude::Uint8Array,
    output: napi::bindgen_prelude::Uint8Array,
    mut len: napi::bindgen_prelude::Uint32Array,
) {
    WIRE.with(|w| {
        let mut w = w.borrow_mut();
        if let Some((_, _, old)) = w.as_mut() {
            // SAFETY: the call is synchronous; JS does not touch `wLen` until it returns.
            let old = unsafe { old.as_mut() };
            if let Some(owner) = old.get_mut(1) {
                *owner = 0;
            }
        }
        // SAFETY: the call is synchronous; JS does not touch `wLen` until it returns.
        if let Some(owner) = unsafe { len.as_mut() }.get_mut(1) {
            *owner = 1;
        }
        *w = Some((input, output, len));
    });
}

/// Copies a result that did not fit into the (now larger) result buffer.
#[napi(js_name = "rustAnythingWireFlush")]
pub fn rust_anything_wire_flush() -> f64 {
    let bytes = PENDING.with(|p| std::mem::take(&mut *p.borrow_mut()));
    WIRE.with(|w| {
        let mut w = w.borrow_mut();
        let Some((_, output, _)) = w.as_mut() else {
            return -1.0;
        };
        // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
        let out = unsafe { output.as_mut() };
        let n = bytes.len().min(out.len());
        out[..n].copy_from_slice(&bytes[..n]);
        n as f64
    })
}

/// Reads the argument bytes (`wLen[0]` of them), runs `f`, and writes its result; a negative
/// return is the size of a result that did not fit, kept for `rustAnythingWireFlush`.
fn wire_io(
    f: impl FnOnce(&mut wire::Reader, &mut wire::Writer) -> Result<(), String>,
) -> napi::Result<f64> {
    WIRE.with(|cell| {
        let mut guard = cell.borrow_mut();
        let Some((input, output, len)) = guard.as_mut() else {
            return Err(napi::Error::from_reason(
                "rust-anything: the wire buffers are not registered",
            ));
        };
        let len = (len.first().copied().unwrap_or(0) as usize).min(input.len());
        let mut w = wire::Writer(SCRATCH.with(|s| std::mem::take(&mut *s.borrow_mut())));
        w.0.clear();
        let result = run(|| f(&mut wire::Reader::new(&input[..len]), &mut w));
        let keep = |w: wire::Writer| SCRATCH.with(|s| *s.borrow_mut() = w.0);
        match result {
            // A result of another shape than the TS type: JS runs the call through JSON.
            Err(e) if e.reason.starts_with(wire::MISMATCH) => {
                keep(w);
                return Ok(f64::NAN);
            }
            Err(e) => {
                keep(w);
                let mut m = wire::Writer::default();
                m.string16(&e.reason);
                // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
                let out = unsafe { output.as_mut() };
                if m.0.len() > out.len() {
                    return Err(e);
                }
                out[..m.0.len()].copy_from_slice(&m.0);
                return Ok(f64::INFINITY);
            }
            Ok(()) => {}
        }
        // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
        let out = unsafe { output.as_mut() };
        let n = w.0.len();
        if n > out.len() {
            PENDING.with(|p| *p.borrow_mut() = w.0);
            return Ok(-(n as f64));
        }
        out[..n].copy_from_slice(&w.0);
        keep(w);
        Ok(n as f64)
    })
}

static S_LINK_LABEL_0: wire::Schema = wire::Schema::Dyn;
static S_LINK_LABEL_1: wire::Schema = wire::Schema::Dyn;
static S_LINK_LABEL_OUT: wire::Schema = wire::Schema::Str16;

/// `linkLabel` over the binary wire.
#[napi(js_name = "linkLabelWire")]
pub fn link_label_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let text: serde_json::Value = wire::read_value(r, &S_LINK_LABEL_0)?;
        let href: serde_json::Value = wire::read_value(r, &S_LINK_LABEL_1)?;
        let out = &port::link_label(text, href)?;
        wire::write_value(w, out, &S_LINK_LABEL_OUT)?;
        Ok(())
    })
}

static S_DROPPED_TABLE_HTML_TEXT_0: wire::Schema = wire::Schema::Dyn;
static S_DROPPED_TABLE_HTML_TEXT_OUT: wire::Schema = wire::Schema::OptJs(&wire::Schema::Str16);

/// `droppedTableHtmlText` over the binary wire.
#[napi(js_name = "droppedTableHtmlTextWire")]
pub fn dropped_table_html_text_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let html: serde_json::Value = wire::read_value(r, &S_DROPPED_TABLE_HTML_TEXT_0)?;
        let out = &port::dropped_table_html_text(html)?;
        match out {
            Some(x0) => {
                w.tag(1);
                wire::write_value(w, x0, S_DROPPED_TABLE_HTML_TEXT_OUT.inner())?;
            }
            None => w.tag(2),
        }
        Ok(())
    })
}

static S_DECODE_HTML_ENTITIES_0: wire::Schema = wire::Schema::Dyn;
static S_DECODE_HTML_ENTITIES_OUT: wire::Schema = wire::Schema::Str16;

/// `decodeHtmlEntities` over the binary wire.
#[napi(js_name = "decodeHtmlEntitiesWire")]
pub fn decode_html_entities_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let value: serde_json::Value = wire::read_value(r, &S_DECODE_HTML_ENTITIES_0)?;
        let out = &port::decode_html_entities(value)?;
        wire::write_value(w, out, &S_DECODE_HTML_ENTITIES_OUT)?;
        Ok(())
    })
}

static S_TRIM_END_CHARS_0: wire::Schema = wire::Schema::Dyn;
static S_TRIM_END_CHARS_1: wire::Schema = wire::Schema::Dyn;
static S_TRIM_END_CHARS_OUT: wire::Schema = wire::Schema::Str16;

/// `trimEndChars` over the binary wire.
#[napi(js_name = "trimEndCharsWire")]
pub fn trim_end_chars_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let text: serde_json::Value = wire::read_value(r, &S_TRIM_END_CHARS_0)?;
        let chars: serde_json::Value = wire::read_value(r, &S_TRIM_END_CHARS_1)?;
        let out = &port::trim_end_chars(text, chars)?;
        wire::write_value(w, out, &S_TRIM_END_CHARS_OUT)?;
        Ok(())
    })
}

static S_TRIM_START_CHARS_0: wire::Schema = wire::Schema::Dyn;
static S_TRIM_START_CHARS_1: wire::Schema = wire::Schema::Dyn;
static S_TRIM_START_CHARS_OUT: wire::Schema = wire::Schema::Str16;

/// `trimStartChars` over the binary wire.
#[napi(js_name = "trimStartCharsWire")]
pub fn trim_start_chars_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let text: serde_json::Value = wire::read_value(r, &S_TRIM_START_CHARS_0)?;
        let chars: serde_json::Value = wire::read_value(r, &S_TRIM_START_CHARS_1)?;
        let out = &port::trim_start_chars(text, chars)?;
        wire::write_value(w, out, &S_TRIM_START_CHARS_OUT)?;
        Ok(())
    })
}
