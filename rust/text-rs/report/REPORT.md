## `text-rs` in Rust

![text-rs report card](card.svg)

| | |
| --- | --- |
| Unit | `packages/contracts/src/text/` (TypeScript/JavaScript) |
| Comparison | exact |
| Recorded cases matched | 1299 / 1299 |
| Speedup, call included | 8.3x slower (geometric mean) |
| Fallback to the original | 0.0% (0 of 1299 recorded cases) |
| Switched on | off |
| End state | not chosen |

| Function | Cases | Original per call | Rust per call | Speedup |
| --- | ---: | ---: | ---: | ---: |
| `linkLabel` | 302 | 2.8 µs | 1.2 µs | 2.3x |
| `droppedTableHtmlText` | 265 | 14.5 µs | 26.6 µs | 1.8x slower |
| `decodeHtmlEntities` | 243 | 124 ns | 907 ns | 7.3x slower |
| `trimEndChars` | 246 | 33 ns | 11.1 µs | 342x slower |
| `trimStartChars` | 243 | 33 ns | 639 ns | 20x slower |

### Kept in TypeScript/JavaScript

| Export | Where | Reason |
| --- | --- | --- |
| `httpUrl` | `packages/contracts/src/text/link-label.ts:10` | uses 'URL', a type the bridge cannot see through: a class or library type crosses as a plain JSON object |

Measured with `rust-anything report` on aarch64, 2 cores, Linux: `diff` replays every recorded case, `bench` times them on both sides as callers call them. Reproduce: `rust-anything diff` and `rust-anything bench` in the crate folder.
