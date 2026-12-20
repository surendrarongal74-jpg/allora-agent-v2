//! JS bindings for `packages/core/src/locale/`: generated from the signatures in `port.rs` by rust-anything.
//! Regenerate with `rust-anything refresh` after changing them.

use napi_derive::napi;

pub mod js;
pub mod port;
pub mod wire;

#[allow(unused_imports)]
use serde_json::Value;

/// rusty_alloc: faster than the system allocator per call, and batches on all cores do
/// not serialize on it.
#[cfg(feature = "global-allocator")]
#[global_allocator]
static GLOBAL: rusty_alloc_api::RustyAlloc = rusty_alloc_api::RustyAlloc;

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

/// `localTimezone`.
#[napi(js_name = "localTimezone")]
pub fn local_timezone() -> napi::Result<String> {
    crate::run(move || {
        let out = port::local_timezone()?;
        Ok(out)
    })
}

/// `sameTimeZone`.
#[napi(js_name = "sameTimeZone")]
pub fn same_time_zone(a: String, b: String) -> napi::Result<bool> {
    crate::run(move || {
        let out = port::same_time_zone(a, b)?;
        Ok(out)
    })
}

/// `timeZonePlace`.
#[napi(js_name = "timeZonePlace")]
pub fn time_zone_place(zone: String) -> napi::Result<String> {
    crate::run(move || {
        let out = port::time_zone_place(zone)?;
        Ok(out)
    })
}

/// `deviceTimezoneStep`.
#[napi(js_name = "deviceTimezoneStep")]
pub fn device_timezone_step(
    device: String,
    account: String,
    kept: String,
) -> napi::Result<Option<String>> {
    crate::run(move || {
        let account = crate::js::from_json(&account)?;
        let kept = crate::js::from_json(&kept)?;
        let out = port::device_timezone_step(device, account, kept)?;
        Ok(out)
    })
}

/// `parseKeptTimezone`.
#[napi(js_name = "parseKeptTimezone")]
pub fn parse_kept_timezone(value: String) -> napi::Result<String> {
    crate::run(move || {
        let value = crate::js::from_json(&value)?;
        let out = port::parse_kept_timezone(value)?;
        crate::js::to_json(&out)
    })
}

/// `textDirectionForLocale`.
#[napi(js_name = "textDirectionForLocale")]
pub fn text_direction_for_locale(locale_tag: String) -> napi::Result<String> {
    crate::run(move || {
        let out = port::text_direction_for_locale(locale_tag)?;
        Ok(out)
    })
}

/// `translate`.
#[napi(js_name = "translate")]
pub fn translate(catalog: String, message: String, values: String) -> napi::Result<String> {
    crate::run(move || {
        let catalog = crate::js::from_json(&catalog)?;
        let values = crate::js::from_json(&values)?;
        let out = port::translate(catalog, message, values)?;
        Ok(out)
    })
}

/// `matchUiLocale`.
#[napi(js_name = "matchUiLocale")]
pub fn match_ui_locale(raw: Option<String>, supported: Vec<String>) -> napi::Result<String> {
    crate::run(move || {
        let out = port::match_ui_locale(raw, supported)?;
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

/// `localTimezone` over the binary wire.
#[napi(js_name = "localTimezoneWire")]
pub fn local_timezone_wire() -> napi::Result<f64> {
    wire_io(|_r, w| {
        let out = &port::local_timezone()?;
        w.string16(out);
        Ok(())
    })
}

/// `sameTimeZone` over the binary wire.
#[napi(js_name = "sameTimeZoneWire")]
pub fn same_time_zone_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let a: String = r.string16()?;
        let b: String = r.string16()?;
        let out = &port::same_time_zone(a, b)?;
        w.bool(*out);
        Ok(())
    })
}

/// `timeZonePlace` over the binary wire.
#[napi(js_name = "timeZonePlaceWire")]
pub fn time_zone_place_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let zone: String = r.string16()?;
        let out = &port::time_zone_place(zone)?;
        w.string16(out);
        Ok(())
    })
}

static S_DEVICE_TIMEZONE_STEP_1: wire::Schema = wire::Schema::Dyn;
static S_DEVICE_TIMEZONE_STEP_2: wire::Schema = wire::Schema::Dyn;

/// `deviceTimezoneStep` over the binary wire.
#[napi(js_name = "deviceTimezoneStepWire")]
pub fn device_timezone_step_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let device: String = r.string16()?;
        let account: serde_json::Value = wire::read_value(r, &S_DEVICE_TIMEZONE_STEP_1)?;
        let kept: serde_json::Value = wire::read_value(r, &S_DEVICE_TIMEZONE_STEP_2)?;
        let out = &port::device_timezone_step(device, account, kept)?;
        match out {
            Some(x0) => {
                w.tag(1);
                w.string16(x0);
            }
            None => w.tag(2),
        }
        Ok(())
    })
}

static S_PARSE_KEPT_TIMEZONE_0: wire::Schema = wire::Schema::Dyn;
static S_PARSE_KEPT_TIMEZONE_OUT: wire::Schema = wire::Schema::OptJs(&wire::Schema::Obj(&[
    ("device", wire::Schema::Str16),
    ("account", wire::Schema::Str16),
]));

/// `parseKeptTimezone` over the binary wire.
#[napi(js_name = "parseKeptTimezoneWire")]
pub fn parse_kept_timezone_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let value: serde_json::Value = wire::read_value(r, &S_PARSE_KEPT_TIMEZONE_0)?;
        let out = &port::parse_kept_timezone(value)?;
        match out {
            Some(x0) => {
                w.tag(1);
                wire::write_value(w, x0, S_PARSE_KEPT_TIMEZONE_OUT.inner())?;
            }
            None => w.tag(2),
        }
        Ok(())
    })
}

/// `textDirectionForLocale` over the binary wire.
#[napi(js_name = "textDirectionForLocaleWire")]
pub fn text_direction_for_locale_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let locale_tag: String = r.string16()?;
        let out = &port::text_direction_for_locale(locale_tag)?;
        w.string16(out);
        Ok(())
    })
}

/// `translate` over the binary wire.
#[napi(js_name = "translateWire")]
pub fn translate_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let catalog: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let message: String = r.string16()?;
        let values: Option<serde_json::Value> = wire::read_dyn_opt(r)?;
        let out = &port::translate(catalog, message, values)?;
        w.string16(out);
        Ok(())
    })
}

static S_MATCH_UI_LOCALE_OUT: wire::Schema = wire::Schema::Str16;

/// `matchUiLocale` over the binary wire.
#[napi(js_name = "matchUiLocaleWire")]
pub fn match_ui_locale_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw: Option<String> = r.opt_js(|r| r.string16())?;
        let supported: Vec<String> = r.list(|r| r.string16())?;
        let out = &port::match_ui_locale(raw, supported)?;
        wire::write_value(w, out, &S_MATCH_UI_LOCALE_OUT)?;
        Ok(())
    })
}
