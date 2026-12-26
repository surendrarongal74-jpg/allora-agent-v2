# AntiChat → ALLORA source-reuse report

Source: [fjenn/antichat-publik](https://github.com/fjenn/antichat-publik) at `113e65e` ("sync: fjenn/antichat 435ea729; publik 1.0.12"), MIT, Copyright (c) 2024 Asghar Ghorbani and Copyright (c) 2026 Finn Jennen (AntiChat changes). AntiChat is a fork of PocketPal AI (MIT) and ports parts of Off Grid (MIT). Target: this repository, branch `antichat-model-ecosystem`, which extends PR #25 (`publik-model-preset`).

## Architecture audit

| Question | AntiChat | ALLORA | Consequence |
|---|---|---|---|
| Phone runtime | React Native 0.87 (bare), MobX stores | Expo React Native (`apps/mobile`), no MobX | Same JavaScript runtime. No JNI or Kotlin port: AntiChat's `llama.rn` integration runs here as is. MobX stores are not brought over; engine state stays in ALLORA's plain engine class with `subscribe`. |
| On-device inference | `llama.rn` 0.13.0-rc.11 | `llama.rn` 0.13.0 (`apps/mobile/lib/local-ai/providers/llama-cpp`) | Already ported in PRs #19–#24 (`mobile/local-ai-*`), merged here from `mobile/local-ai-chat` instead of porting a second time. |
| Sign-in | Sign in with publik gate before the app opens | Better Auth with Google, Apple and OIDC (`packages/auth/src/social.ts`); there is no Firebase in this repository | ALLORA's sign-in stays primary. publik is an optional model provider, never a gate. |
| Cloud models | `src/publik/cloud.ts` swaps the chat engine for publik's OpenAI-compatible endpoint | Model connections in `packages/adapters` (OpenAI-compatible presets, credentials per user, `apps/api/src/routes/models.ts`); PR #25 adds publik as a preset with the user's own key | publik reuses ALLORA's connection and router; AntiChat's parsing and wallet logic are adapted into `packages/adapters/src/providers/model-account/publik/`. |
| Router | One cloud model or the phone model per chat | Main + fallback model per bot, image checks (`packages/adapters/src/models/model-roles.ts`, `model-vision.ts`), phone/cloud execution mode (`apps/mobile/lib/local-ai/chat/execution-mode.ts`) | The capability-aware router is new work in `packages/core/src/models/model-router.ts`, built on those. |
| Memory, agents, MCP | Local memory and tools for one phone user | Server-side per-user memory (`packages/memory`), agents (bots), MCP integrations | Untouched. Switching publik accounts changes only the publik credential record. |

## Per-file table

Status: **reused** = copied with only syntax/import changes; **adapted** = AntiChat's logic, changed to fit ALLORA; **reference** = read for behaviour, ALLORA code written against it; **not reused** = deliberately left out (reason given); **already in ALLORA** = ported earlier in PRs #19–#24.

| AntiChat source | What it implements | Dependencies | Direct reuse? | Adaptation | ALLORA destination | Status |
|---|---|---|---|---|---|---|
| `src/antichat/engine/models/catalog/bundled.json` | Measured model catalogue: models, sizes, hashes, licences, device classes, ladder | none (data) | Yes | Schema split into zod types; policy gains speed floor and calibration window | `apps/mobile/lib/local-ai/catalog/bundled-catalog.json` | already in ALLORA; policy fields added here |
| `catalog/types.ts`, `catalog/parse.ts`, `catalog/lookup.ts` | Catalogue types, validation, lookups | none | Partly | zod schema instead of hand-written checks | `apps/mobile/lib/local-ai/catalog/{catalog-types,parse-catalog,catalog-lookup}.ts` | already in ALLORA |
| `catalog/store.ts`, `catalog/remote.ts`, `catalog/signature.ts` | Remote catalogue refresh with signature check | RN fs, crypto | No | Needs ALLORA's own signing key and hosting | — | not reused (no remote catalogue host for ALLORA yet) |
| `device/{classify,memory,probe,types}.ts` | Device class from measured memory and chip | native module | Yes (logic) | Expo module `rakazo-hardware-info` instead of AntiChat's native code | `apps/mobile/lib/local-ai/device/*`, `apps/mobile/modules/rakazo-hardware-info` | already in ALLORA |
| `policy/select.ts` | Automatic pick, ladder step-down, context halving, upgrade offer | catalogue | Yes (logic) | Same algorithm; history of demotions persisted by the engine | `apps/mobile/lib/local-ai/policy/select-model.ts` | already in ALLORA |
| `policy/fit.ts` | Does a model fit the measured budget at a context size | none | Yes | — | `apps/mobile/lib/local-ai/policy/model-fit.ts` | already in ALLORA |
| `policy/initChain.ts` | Load fallback chain (GPU → fewer layers → CPU → smaller context), from Off Grid | llama.rn | Yes (logic) | — | `apps/mobile/lib/local-ai/policy/init-chain.ts` | already in ALLORA |
| `policy/download.ts` | Download plan: Wi-Fi/cellular, storage | none | Yes (logic) | — | `apps/mobile/lib/local-ai/policy/download-policy.ts` | already in ALLORA |
| `policy/storeFit.ts` | Store fit levels `great` / `ok` / `too_large` | catalogue, select | Yes (logic) | `ok` split by AntiChat's own two reasons; measured speed added; four labels Runs Great / Runs Well / May Run Slowly / Not Compatible | `apps/mobile/lib/local-ai/policy/compatibility.ts` | **adapted (this PR)** |
| `policy/calibration.ts` | SpeedMeter over a 5 s window, verdict against 8 tokens/s floor, one offer of a smaller model | catalogue, select | Yes | Speed record persisted with time; under-floor model demoted (`too_slow`) so it is not auto-picked but stays selectable | `apps/mobile/lib/local-ai/policy/calibration.ts` | **reused (this PR)** |
| `policy/lowMemory.ts` | Order of release under memory pressure; switch to a smaller model on the second release in 10 min | catalogue, select | Yes | ALLORA has no helper models or projector on the phone yet (inputs empty) | `apps/mobile/lib/local-ai/policy/low-memory.ts`; engine `relieveMemoryPressure`; `chat/lifecycle.ts` | **reused (this PR)** |
| `__tests__/calibration.test.ts`, `__tests__/lowMemory.test.ts` | Tests for the above | jest | Yes | jest → vitest imports | `apps/mobile/lib/local-ai/policy/{calibration,low-memory}.test.ts` | **reused (this PR)** |
| `models/engine.ts` | Model state machine, load, calibration hook, crash journal | MobX, llama.rn | Partly | ALLORA engine without MobX; calibration hook added in `generate` | `apps/mobile/lib/local-ai/engine/model-engine.ts` | already in ALLORA; calibration and memory pressure **adapted (this PR)** |
| `engine/downloads/*` | Resumable download, hash check | react-native-fs | Logic only | `expo-file-system` instead of RNFS | `apps/mobile/lib/local-ai/downloads/*` | already in ALLORA |
| `ui/models/ManageModelsScreen.tsx`, `ModelRow.tsx`, `ModelDetailsSheet.tsx` | Model store screens | AntiChat UI kit | No | Interaction pattern only (row with label, size, action; details sheet) in ALLORA's design system | `apps/mobile/app/(settings)/on-this-phone/*` | reference |
| — (no search in AntiChat) | Model search | — | — | New | `apps/mobile/lib/local-ai/policy/model-search.ts` | **new (this PR)** |
| `src/publik/cloud.ts` `parseCloudModels`, `prettyModelName` | GET /models → tiers + exact `vendor/model` names | none | Yes (logic) | Keeps price and capabilities; keeps `available:false` and fellows-only rows marked so the selector can say why; never offers bare aliases; no MobX | `packages/adapters/src/providers/model-account/publik/publik-catalog.ts` | **adapted (Phase 5)** |
| `src/publik/publik.ts` `readWallet`, `PublikUnreachable` | GET /wallet with captive-portal-safe error handling | fetch | Yes (logic) | `deadlineSignal`, `readBoundedJsonResponse`; maps to trial active / ending / expired, paid, disconnected (`packages/core/src/models/model-account-state.ts`); percent only | `packages/adapters/src/providers/model-account/publik/publik-wallet.ts` | **adapted (Phase 5)** |
| `src/publik/publik.ts` `provision` | POST /installs with the app token, replay handling | fetch, keychain | Yes (logic) | Server side, one install per ALLORA user, `PUBLIK_APP_TOKEN` + `PUBLIK_INSTALL_SECRET` env; AntiChat's token is not copied. Follows publik's server module (`ensureUser`, HMAC install IDs, replay/revoked generations, telemetry); `APP_SLUG = "allora-agent-v2"` | `packages/adapters/src/providers/model-account/publik/publik-install.ts` | **adapted (Phase 5)** |
| `src/publik/publik.ts` `topUpUrlFrom402` | 402 message + one link | none | Yes | Extended with publik's usage headers and 429 types | `publik-usage.ts` | **adapted (Phase 5)** |
| — (AntiChat keeps the key in the phone keychain) | Server-side store for each user's publik install key | `@rakazo/db`, secret store | — | New: sealed in the `secrets` table, kind `model_account:publik`, one row per user, deleted with the user | `publik-install-store.ts` | **new (Phase 5)** |
| — | Optional model-account provider interface, publik implementation and env factory (null without `PUBLIK_APP_TOKEN` + `PUBLIK_INSTALL_SECRET`) | — | — | New | `packages/adapters/src/model-accounts/{model-account-provider,model-account-factory}.ts`, `publik/publik-account.ts` | **new (Phase 5)** |
| `src/publik/publik.ts` `MODELS` (tiers only) | AntiChat always asks for a tier | none | Partly | New: ALLORA Fast / Balanced / Smart over `publik-fast` / `publik-balanced` / `publik-smart`, each enabled only when the live GET /models lists it; exact-model choice refuses bare aliases, unlisted, unavailable and fellows-only names | `publik/publik-tiers.ts` | **new (Phase 6)** |
| `src/publik/engine.ts` | Streaming completion engine for publik | OpenAI client | No | ALLORA already streams through its OpenAI-compatible provider (PR #25) | `packages/adapters/src/providers/pi/models/pi-openai-compatible-provider.ts` | not reused (ALLORA's streaming kept) |
| `src/publik/PublikGate.tsx`, `PublikStartScreen.tsx`, `PublikSignIn.tsx` | Gate before the app; in-app sign-in web view | react-native-webview | No | publik must stay optional in ALLORA, so no gate. The official RN module (publikhq.com/sdk/publik.rn.md) is the source for the mobile sign-in view when it is wired | — | not reused (gate conflicts with ALLORA sign-in) |
| `publik-app-token.txt` | AntiChat's public app token | — | **Never** | ALLORA registers its own app | env `PUBLIK_APP_TOKEN` | not copied |
| `publik/*.sh`, `publik/layer-files.txt` | AntiChat's sync of the publik layer | bash | No | Release tooling of AntiChat | — | not reused |
| `android/`, `ios/` | Native projects of a bare RN app | Gradle, Xcode | No | ALLORA uses Expo prebuild and config plugins | — | not reused |
| `docs/UPSTREAM-PATCHES.md`, `patches/` | Patches to PocketPal and llama.rn | patch-package | No | Not applied: ALLORA pins the `llama.rn` 0.13.0 release. Whether any AntiChat patch is still needed has not been verified on a device | — | reference (open) |

## Phase 5 status

Written and unit-tested with a fake publik (no live calls in tests): install minting, replay and revoked generations, sign-in state, claimed fallback while publik is unreachable, disconnect, telemetry opt-outs, wallet state mapping, catalogue parsing, 402/429 handling and the sealed install store. Not yet wired: the API routes that call `connect`/`status`/`disconnect` and the router's use of `keyFor` (Phases 6–7), and the mobile sign-in view (Phase 9).

## Phase 6 status

The live GET /models of 2026-12-25 (with an install key minted from ALLORA's own app token; no key is stored in the repository) lists all three tiers: `publik-fast` → Claude Haiku 4.5 (not GLM 5.3 Flash as the spec's example said), `publik-balanced` → `xiaomi/mimo-v2.6-pro`, `publik-smart` → `openai/gpt-6-sol`, plus 16 exact pinned names with prices. A trimmed copy of that answer is the test fixture `publik/fixtures/models-2026-12-25.json`. The tiers are enabled from the live list each time, never from this snapshot.

## Licensing

See the Licensing section of the PR and `NOTICE`. AntiChat's MIT notice covers its code only; each dependency keeps its own licence and each downloaded model its own (shown before download from the catalogue's `licence` field).
