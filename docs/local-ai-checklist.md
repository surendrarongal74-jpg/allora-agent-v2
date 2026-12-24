# Local AI implementation checklist

The on-device AI roadmap for the mobile app, built on the existing Expo / React Native app with
llama.rn (llama.cpp). Each step lands as its own stacked pull request.

"Code done" means implemented and covered by unit tests. "Verified on a phone" means someone ran it
on a real Android device with a real GGUF model. Nothing below is verified on a phone yet.

## Steps 1 to 6 (engine, catalogue, device, downloads, runtime, settings)

- [x] Code done in the earlier pull requests, up to the On this phone settings screen.
- [ ] Verified on a phone.

## Step 7: Local AI chat

| Acceptance item                                             | Code done                                                                                  | Verified on a phone |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------- |
| 1. Download a GGUF model                                    | yes (step 4)                                                                               | no                  |
| 2. Load that model, refusing a file without the GGUF header | yes                                                                                        | no                  |
| 3. Open the existing chat                                   | yes, Local and Hybrid modes reuse the thread screen                                        | no                  |
| 4. Send a message                                           | yes                                                                                        | no                  |
| 5. The model writes a real answer on the phone              | yes, through llama.rn                                                                      | no                  |
| 6. The answer streams into the chat, with Stop              | yes                                                                                        | no                  |
| 7. Chat works without internet in Local mode                | yes, routing never needs the network in Local                                              | no                  |
| 8. Conversations persist, one folder per account            | yes                                                                                        | no                  |
| 9. Switch between installed models                          | yes, from the chat model screen                                                            | no                  |
| 10. Memory and model failures handled safely                | yes: timeout, stop, release on background and low memory, load errors shown with an action | no                  |

Also done for Step 7:

- [x] Cloud, Local and Hybrid modes, chosen per device on the chat model screen.
- [x] Hybrid sends a message to the cloud only after the user allows it for that conversation, and
  only that message, never the local history.
- [x] Tool calls written by a local model are refused until tools have a permission system.
- [x] Oldest turns are trimmed so a conversation fits the model's context.
- [x] Unit tests for the chat layer, the message mapping and the composer's Stop button.

Known limits:

- Local and Hybrid apply to one-to-one chats only; group and read-only chats stay in the cloud.
- Attachments, skills and mentions are not sent to a local model; only the text is.
- In Hybrid, the thread shows the local conversation, so a reply the cloud writes to a message the
  user sent there appears when the chat is switched back to Cloud, not inline.
- Image input is not available on the phone (no vision projector download).
- Not tested on real Android hardware, and no genuine GGUF model has been run end to end.

## Step 8: Release prep (code side)

Branch `mobile/local-ai-release`. Real-device runs were out of scope for this step.

### Done in code and unit tested

- [x] Feature flag `localAi` (`lib/local-ai/release/feature-flag.ts`): on in development builds,
  off in release builds unless the build sets `EXPO_PUBLIC_LOCAL_AI=on`. Gates the On this phone
  row in Models, the Runs on section of the chat model screen, and `useLocalThread`.
- [x] Per-answer metrics (`release/metrics.ts`): model id, load ms (when the answer loaded the
  model), first-token ms, total ms, prompt and completion tokens (from the runtime), tokens per
  second after the first token, outcome (ok, stopped, timeout, error with code) and whether the app
  was backgrounded. Kept as the last 50 per account at
  `<documents>/local-ai/metrics/<sha256(accountId)>.json`; never sent off the phone. Peak memory is
  not recorded: the runtime does not report it, and it is not estimated.
- [x] Benchmark runner (`release/benchmark.ts`): three fixed short prompts against the loaded model
  through the real runtime, reloading per run; medians of load, first token and tokens per second.
  "Run benchmark" row on the On this phone screen while a model is in use.
- [x] Acceptance tests (`release/acceptance.test.ts`): offline local answer; smaller model on less
  memory and refusal of a model the phone cannot hold; interrupted download resumes; bad checksum
  and bad file header rejected; background and memory warning stop the answer and release the
  model; removing a model deletes its file, unloads it and leaves no stored record naming it; one
  account cannot read another's conversations; Hybrid never sends to the cloud without consent.

### Needs real-device runs

- [ ] Benchmark on each RAM/CPU class (4, 6, 8, 12, 16 GB; low, mid and flagship chips) on iOS and
  Android, and record the medians against the catalogue's class defaults.
- [ ] Thermal: sustained answering for 10+ minutes; watch for throttling and tokens/s decay.
- [ ] Battery drain per 10 answers on a mid-range phone.
- [ ] Peak memory during load and answer (Xcode Instruments, Android Studio profiler), since the app
  does not measure it.
- [ ] Real backgrounding and memory-warning behaviour with a genuine GGUF model loaded.
- [ ] A genuine model downloaded end to end over Wi-Fi and cellular, including an interrupted
  download.
- [ ] Decide when to set `EXPO_PUBLIC_LOCAL_AI=on` for production builds.

### Third-party licence register

| Component | Licence | Notes |
| --- | --- | --- |
| llama.rn 0.13.0 | MIT | React Native binding; bundles llama.cpp. |
| llama.cpp | MIT | Inference engine, built into llama.rn. |

Catalogue models (`apps/mobile/lib/local-ai/catalog/bundled-catalog.json`). The licence comes from
the catalogue's `licence` field; each must still be checked against the model card of the exact GGUF
file before release, since a quantised repack can carry different terms.

| Model id | Licence (catalogue) | Open source | Notice |
| --- | --- | --- | --- |
| `lfm3-1.7b` | LFM Open License v1.0 (`LFM-1.0`) | no | Free to use. Commercial use only for organisations under $10M annual revenue. |
| `lfm3-vl-2b` | LFM Open License v1.0 (`LFM-1.0`) | no | Free to use. Commercial use only for organisations under $10M annual revenue. |
| `qwen3.5-2b` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `gemma-4-e2b-qat` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `qwen3.5-4b` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `gemma-4-e4b-qat` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `qwen3.5-9b` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `gemma-4-12b-qat` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `smollm3-3b` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `granite-4.0-micro` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `ministral-3-3b` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `phi-4-mini` | MIT License (`MIT`) | yes |  |
| `ministral-3-8b` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `ministral-3-14b` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `granite-4.1-3b` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `granite-4.1-8b` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `llama-3.2-1b` | Llama 3.2 Community License (`Llama-3.2`) | no | Free to use. Services with over 700 million monthly users need a licence from Meta. |
| `llama-3.2-3b` | Llama 3.2 Community License (`Llama-3.2`) | no | Free to use. Services with over 700 million monthly users need a licence from Meta. |
| `llama-3.1-8b` | Llama 3.1 Community License (`Llama-3.1`) | no | Free to use. Services with over 700 million monthly users need a licence from Meta. |
| `deepseek-r1-qwen-1.5b` | MIT License (`MIT`) | yes |  |
| `deepseek-r1-qwen-7b` | MIT License (`MIT`) | yes |  |
| `deepseek-r1-qwen3-8b` | MIT License (`MIT`) | yes |  |
| `phi-4-mini-reasoning` | MIT License (`MIT`) | yes |  |
| `qwen2.5-coder-1.5b` | Apache License 2.0 (`Apache-2.0`) | yes |  |
| `qwen2.5-coder-7b` | Apache License 2.0 (`Apache-2.0`) | yes |  |
