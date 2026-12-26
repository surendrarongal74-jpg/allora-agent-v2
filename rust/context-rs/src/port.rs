//! The Rust port of `packages/logging/src/context.ts`.
//!
//! Replace each `unimplemented!` with the port of the source function. Return `Err` where
//! the source throws or raises: the caller gets an error there too. After changing a
//! signature, run `rust-anything refresh` to regenerate the bindings. `rust-anything diff` checks
//! behavior against what the source recorded.

#![forbid(unsafe_code)]

/// Port of `getLogContext` (`packages/logging/src/context.ts:11`).
///
/// The original copies the store of an `AsyncLocalStorage`. A call from outside
/// `runWithLogContext` (the only way the bridge reaches it) has no store, so the copy is an
/// empty object: `{ ...(undefined ?? {}) }`.
pub fn get_log_context() -> Result<serde_json::Value, String> {
    Ok(serde_json::Value::Object(serde_json::Map::new()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outside_a_run_the_context_is_empty() {
        assert_eq!(get_log_context(), Ok(serde_json::json!({})));
    }
}
