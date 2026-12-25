# AntiChat + publik integration: release checklist

This checklist tracks the remaining work for PR #31. It distinguishes repository work from checks that require a real device, third-party account, or repository-owner permission.

## Repository implementation already present

- AntiChat-derived GGUF/llama.cpp local model runtime, model catalogue, device-fit policy, resumable downloads, fallback handling, calibration, low-memory policy, search, and local/cloud/hybrid controls.
- publik OpenAI-compatible endpoint and tier filtering.
- Optional publik install/claim flow, in-app claim WebView, per-ALLORA-user SecureStore records, encrypted ALLORA model credential storage, and account usage panel.
- MIT license notices and source-reuse report.
- Native app version bumped to 1.0.22.

## Remaining engineering work

### 1. Paid-request permission gate — required before enabling publik broadly

The current model-selection alert is only a warning. It is not authorization for every request.

Implement the gate in the chat-send path, not only in model settings:

1. Identify whether the resolved model credential uses `https://publikhq.com/api/v1`.
2. Before dispatching each request, pause and show a clear confirmation that the request may consume publik trial, plan, or credits.
3. Include the model/tier and the applicable pricing information when the upstream model catalogue exposes it. Do not invent an exact price when it is unavailable.
4. Do not send the request until the user approves; cancel cleanly if they decline.
5. Do not treat approval of one message as approval for later messages.
6. Add unit tests for approve, reject, cancellation, fallback-model selection, retries, and multi-turn/tool-call paths.
7. Confirm the gate cannot be bypassed by background agents, retries, or tool continuation.

Do not claim a guaranteed maximum charge unless the upstream API provides an enforceable reservation/cap mechanism. The documented response charge/reservation headers arrive with the response; they are not, by themselves, a pre-request quote.

### 2. Dependency security

- Inspect the uploaded `dependency-audit` workflow artifact and identify each direct/transitive dependency with a high or critical advisory.
- Update to patched compatible versions and regenerate `pnpm-lock.yaml` with the repository's pinned pnpm version.
- Run the affected package tests, workspace checks, and the dependency audit again.
- Do not suppress the audit or add broad advisory ignores merely to turn the check green.

The audit report on the current branch identified vulnerabilities in the workspace lockfile. The fact that some versions also exist on `main` does not remove the need to remediate them.

### 3. GitHub Dependency Review

Repository owner/admin action required:

1. Open Settings → Advanced Security → Dependabot.
2. Enable the Dependency graph.
3. Re-run the Dependency Review check on PR #31.

If the repository UI labels differ, open the Security analysis settings page linked by the failed GitHub check.

### 4. Automated checks

Wait for all PR checks to finish. Investigate failures; do not treat queued, skipped, or in-progress jobs as passes. Confirm that the relevant mobile TypeScript checks and unit tests actually execute, in addition to the iOS simulator and native runtime jobs.

### 5. Real-device local-model validation

On supported Android devices, verify:
- model catalogue and device/RAM fit labels;
- download start, pause/resume, retry, cancellation, and integrity validation;
- model load, inference, unload, and app restart;
- low-memory fallback and recovery;
- local/cloud/hybrid switching;
- no cross-account or cross-conversation data leakage.

Record device model, Android version, RAM, model ID, and test result. Also run iOS checks on a physical device before claiming iOS local inference is supported.

### 6. Real publik integration validation

After ALLORA's own publik app registration is issued:
- configure `EXPO_PUBLIC_PUBLIK_APP_SLUG` and `EXPO_PUBLIC_PUBLIK_APP_TOKEN` in EAS preview and production environments;
- test install provisioning, claim completion, wallet status, model discovery, chat, disconnect, and reconnect;
- verify one ALLORA user cannot see another user's publik key/account state;
- verify the app works normally when publik is not configured.

Never use AntiChat's app token or a real user's personal key as the app-registration token.

### 7. Telemetry decision

Telemetry is intentionally disabled. It may remain disabled for the first release; telemetry is not a release blocker if ALLORA does not promise it. If telemetry is later enabled, add explicit opt-in, a clear privacy disclosure, lifecycle-safe event delivery, and tests proving prompts, chat contents, and credentials are never sent.

## Release operator checklist

The release operator must supply/configure:
- ALLORA's publik app slug and public app-registration token (EAS environment variables);
- an Expo project owned by ALLORA and the production API URL;
- Android/iOS application identifiers and signing credentials;
- store metadata, privacy answers, support URL, screenshots, and review credentials;
- GitHub Dependency Graph enabled by a repository admin.

Do not merge or publish until the engineering checks and the relevant real-device/account validations above have passed.
