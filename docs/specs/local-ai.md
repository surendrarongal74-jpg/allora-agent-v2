# Local AI on the phone: implementation spec

Status: proposal. Milestone 1 of bringing AntiChat's on-device AI into ALLORA.

Source studied: [fjenn/antichat-publik](https://github.com/fjenn/antichat-publik) at `9867ad8`
(MIT, a PocketPal AI fork; parts of its model-loading chain are ported from Off Grid, also MIT).

## 1. Why this spec differs from the original blueprint

The first blueprint assumed ALLORA was a Kotlin + Jetpack Compose + Firebase app. This repository is
not: it is a TypeScript monorepo (API, worker, web, Electron desktop and an Expo React Native mobile
app on Postgres + Prisma). That changes the plan in two ways.

1. **Most of the blueprint already exists here.** ALLORA v2 already has, on the server:
   MCP and connector integrations (`packages/adapters/src/integrations`), approvals and permission
   levels (`docs/approvals.md`), memory with shared memory and optional memory providers
   (`packages/memory`, `docs/memory.md`), model routing with fallbacks and an approval model
   (`docs/models.md`), voice and dictation (`apps/mobile/lib/voice`), usage and billing. None of
   that should be rebuilt from AntiChat.
2. **The real gap is on-device inference.** Every model call in ALLORA runs on a server today. What
   AntiChat adds is a model that runs on the phone, picked for that phone, working offline. Because
   AntiChat is itself React Native, its engine ports into `apps/mobile` as TypeScript, with no Kotlin
   rewrite and no new native bridge beyond the runtime package.

Do not import Room, Firestore, Firebase rules or Kotlin modules from the first blueprint. Do not
replace any existing server subsystem.

## 2. Scope of Milestone 1

In:

- Detect the phone's capability (RAM, chip class, free storage) and classify it.
- Show a catalogue of local models that fit, with the recommended one first.
- Download a model (resumable, metered-network confirmation, integrity check), load, unload, remove.
- A local chat: streaming answers from the on-device model, working in airplane mode.
- Memory-pressure handling: unload or switch to a smaller model instead of crashing.
- Crash recovery: if the app died in native code while loading, use safer settings next launch.
- Hybrid hand-off: when online and signed in, a local chat can be sent to a bot to continue.

Out (later milestones, section 9): local tool calls, on-device embeddings and document search,
on-device speech-to-text, the phone serving as a model provider for server runs.

## 3. Product behaviour

- **Settings → Models → On this phone** lists local models (recommended first, then by fit). Each
  row shows size, fit (runs well, runs, too large) and licence. Licence is shown before download.
- **First use:** one action downloads and loads the recommended model. Downloads over cellular ask
  first.
- **Local chat** is a chat with "On this phone" as its model. It never leaves the device. It is
  stored locally, not in Postgres, and is not visible on web or desktop.
- **Continue with a bot:** in a local chat, an action sends the transcript to a chosen bot as the
  start of a normal thread. This is an explicit user action and goes through the existing AI data
  sharing consent.
- Problems (slow model, low memory, load fell back, storage limited) appear inline in the chat or
  settings, never as blocking alerts. This mirrors AntiChat's `ModelNotice` design.
- Keep copy minimal (AGENTS.md UI rules): no explainer text; use native pickers, sheets and menus.

## 4. Architecture

```
apps/mobile/lib/local-ai/
  engine/            lifecycle and state machine (port of models/engine.ts, state.ts)
  device/            probe, classify, memory budget (port of models/device/*)
  policy/            select, fit, download, low memory, init chain (port of models/policy/*)
  catalog/           catalogue types, parse, lookup, bundled catalogue JSON
  downloads/         resumable download + hash check (built on expo-file-system)
  chat/              local chat store, prompt assembly, streaming
  runtime/           LocalModelRuntime interface (provider-neutral)
  providers/
    llama-cpp/       the only folder that imports the runtime package
  screens/           Settings → On this phone, local chat
```

Rules from AGENTS.md this layout keeps:

- **Provider-neutral boundary.** Everything outside `providers/llama-cpp/` talks to
  `LocalModelRuntime`. No vendor or package names in shared code, settings, routes or UI.
- **Optional and dynamically loaded.** The runtime package is loaded with `import()` only when the
  user opens local AI, so it does not grow startup code.
- **Folder ≤ 40 code files, file ≤ 1,000 lines.** AntiChat's `models/engine.ts` is 1,271 lines and
  must be split on port (lifecycle, notices, speed measurement).
- **Timers** use `useTimeout` / `useNow`; failures the caller can ignore use `bestEffort`.

Open question for maintainers: the vendor-folder rule names `packages/adapters/src/providers/`,
which is server code. A native mobile runtime cannot live there. Proposed: allow
`apps/mobile/lib/local-ai/providers/<id>/` as the mobile equivalent and extend the
`no-vendor-names-outside-adapters` and `import-boundaries` checks to recognise it.

### 4.1 Runtime interface

```ts
export type LocalModelHandle = { readonly id: string };

export type LocalLoadOptions = {
  contextTokens: number;
  gpuLayers: number;      // 0 = CPU only; set by the init chain
  threads: number;
  useMmap: boolean;
};

export type LocalGenerateRequest = {
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  maxTokens: number;
  temperature: number;
  stop?: string[];
  signal: AbortSignal;
};

export type LocalToken = { text: string; done: boolean };

export interface LocalModelRuntime {
  load(path: string, options: LocalLoadOptions): Promise<LocalModelHandle>;
  generate(handle: LocalModelHandle, request: LocalGenerateRequest): AsyncIterable<LocalToken>;
  unload(handle: LocalModelHandle): Promise<void>;
  memoryInUseBytes(handle: LocalModelHandle): Promise<number>;
}
```

The init chain (port of `models/policy/initChain.ts`) calls `load` with progressively safer options
(fewer GPU layers, smaller context, CPU only) until one succeeds, and records the result so the next
launch starts from the setting that worked.

### 4.2 Model state

Port `models/state.ts` as is. States: `not_installed → downloading ⇄ paused → verifying →
installed → loading → ready`, plus `failed` with a reason and a retry point. The UI only draws
state and notices; it never decides policy.

### 4.3 Local storage

Local chats and model records live on the device only:

- Model files: app document directory, `local-ai/models/<modelId>/`.
- Model and download records, local chats and messages: a small SQLite database on the device
  (expo-sqlite), encrypted at rest using a key in `expo-secure-store`.
- Nothing here syncs to the server. Account deletion on the server does not touch it; "Remove local
  data" in Settings → On this phone does.

## 5. AntiChat file map

Port means bring the logic across, split to fit the file limits, rename to the layout above and
re-test. Reference means read it for the approach; ALLORA already has its own version.

| AntiChat (`src/antichat/engine/…`) | Action | ALLORA destination |
|---|---|---|
| `models/engine.ts` (1,271 lines) | Port, split in three | `local-ai/engine/` |
| `models/port.ts` | Port | `local-ai/engine/model-port.ts` |
| `models/state.ts` | Port | `local-ai/engine/model-state.ts` |
| `models/capabilities.ts` | Port | `local-ai/engine/capabilities.ts` |
| `models/storage.ts` | Port | `local-ai/downloads/model-storage.ts` |
| `models/device/probe.ts`, `classify.ts`, `memory.ts` | Port | `local-ai/device/` |
| `models/policy/select.ts`, `fit.ts`, `download.ts`, `lowMemory.ts`, `initChain.ts` | Port | `local-ai/policy/` |
| `models/catalog/*` incl. `bundled.json` | Port; review every model licence | `local-ai/catalog/` |
| `downloads/*` | Port onto expo-file-system | `local-ai/downloads/` |
| `models/__tests__/*` | Port with the code | next to each file |
| `tools/runner.ts`, `loopGuard.ts`, `repair.ts`, `textFallback.ts`, `schema.ts` | Milestone 2 | `local-ai/tools/` |
| `memory/*`, `embeddingRuntime.ts`, `files/*` | Milestone 3 | `local-ai/memory/`, `local-ai/files/` |
| `voice/stt/*` (on-device speech) | Milestone 4 | `apps/mobile/lib/voice/` |
| `mcp/*` | Reference only | existing `packages/adapters/src/integrations` |
| `search/*` | Reference only | existing server tools |
| `tools/execute.ts` permission checks | Reference only | existing approvals |

Android native code in the blueprint (`android/app/src/main/java/com/pocketpalai/…`,
`jni/CMakeLists.txt`) is not needed: the runtime package ships its own native build and Expo
prebuild links it. Read `HardwareInfoModule.kt` only if `expo-device` cannot report what the device
probe needs (total RAM and chip); if it cannot, add a small Expo module under `apps/mobile/modules/`.

## 6. Dependencies

| Package | Purpose | Licence |
|---|---|---|
| `llama.rn` (new) | On-device GGUF inference (llama.cpp) | MIT |
| `expo-sqlite` (new) | Local chats and model records | MIT |
| `expo-file-system` (already used) | Model downloads | MIT |
| `expo-device` (new) | RAM and device class | MIT |
| `@react-native-community/netinfo` (new) | Metered network check | MIT |

The runtime needs a development build (not Expo Go); the app already uses EAS builds. Add its
config plugin to `app.config.ts` and check the Android bundle size check still passes
(`.github/scripts/check-android-bundle.py`): the native library adds roughly tens of MB per ABI,
so consider shipping it only for `arm64-v8a`.

## 7. Model catalogue and licences

- Start from AntiChat's `bundled.json`; keep its measured device-class ladder (classes A to E).
- Ship metadata only. Weights download from their published source on request.
- Every entry carries its licence name and whether it is open source; show it before download.
- Keep a licence register in `NOTICE` for ported code (AntiChat/PocketPal MIT and Off Grid MIT
  copyright lines) and in the catalogue for models. ALLORA is Apache-2.0; MIT code may be included
  with its notice kept.
- Leave AntiChat's opt-in "unrestricted" models out of Milestone 1. They need an age gate and a
  policy decision first.

## 8. Tests and acceptance

Port AntiChat's unit tests with the code (selection, fit, download policy, init chain, state
machine, catalogue parsing); they are pure TypeScript and run offline under vitest.

Acceptance on two real phones, one 6 GB and one 8 GB+ RAM Android:

1. The recommended model fits the device class and downloads, verifies and loads.
2. A killed download resumes from where it stopped; a corrupted file fails verification and
   re-downloads.
3. Cellular download asks first.
4. In airplane mode, a local chat streams a reply.
5. Under memory pressure the model unloads or switches to the smaller one, and a notice says so.
6. After a forced crash during load, the next launch loads with the safer setting.
7. "Continue with a bot" creates a normal thread with the transcript, after data sharing consent.
8. App startup bundle size check passes with local AI unused.

Record per device: time to first token, tokens per second, peak memory, model load time.

## 9. Later milestones

- **M2 Local tools.** Port `tools/runner.ts`, `loopGuard.ts`, `repair.ts`, `textFallback.ts` for
  small-model tool calling. Only device-safe tools (calendar read, notes, timers). Every write goes
  through the existing approval flow when online, and is refused offline.
- **M3 Local memory and documents.** On-device embeddings and retrieval over local chats and
  attached files; optional sync of memory notes to a bot with consent.
- **M4 On-device dictation.** Offer on-device speech-to-text as a dictation provider.
- **M5 Hybrid routing.** A routing policy that answers simple turns locally and sends the rest to
  the user's server model, with the user's chosen default (Local, Server, Automatic).

## 10. Work breakdown for Milestone 1

One PR each, in order:

1. Runtime interface, provider folder rule and checks update, dependency and config plugin.
2. Device probe, classification and memory budget, with tests.
3. Catalogue, selection and fit policy, with tests.
4. Downloads with resume, metered check and hash verification.
5. Engine state machine, init chain and crash recovery.
6. Settings → On this phone screen.
7. Local chat storage and screen with streaming.
8. Memory-pressure handling and notices.
9. Continue with a bot.
