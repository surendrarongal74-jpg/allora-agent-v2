# ALLORA Mobile Companion Experience — Design Specification

Status: design baseline for implementation
Target: `apps/mobile` (Expo / React Native)
Reference direction: the supplied Bolo-style companion reel, reinterpreted as ALLORA rather than copied.
Brand rule: keep ALLORA's orange A / orbital identity. Do not replace it with a generic green creature or robot.

## 1. Product direction

Make ALLORA feel like a calm, living AI companion that can also execute serious work. The interface should feel warm, tactile and approachable, while retaining the existing agent power, privacy controls and developer capabilities.

- Soft mint/sea-glass surfaces as a supporting palette; ALLORA orange is the signature accent.
- Warm near-white canvas, deep teal for focused voice/onboarding moments, dark theme remains fully supported.
- Rounded cards, generous breathing room, restrained borders, clear hierarchy.
- One obvious primary action per screen. Secondary actions move into menus or detail screens.
- No fake task completion, fake provider status, fabricated bookings, or decorative controls that do nothing.
- Preserve accessibility, reduced-motion support, dynamic type, RTL and localization.

## 2. Design tokens and visual language

Create a mobile-only companion palette layered on the existing semantic tokens; do not globally recolor web/desktop or break shared token contracts.

| Token role | Direction |
| --- | --- |
| App canvas | warm ivory / soft mist |
| Raised surface | white with subtle warm tint |
| Companion surface | pale mint, used sparingly |
| Brand accent | ALLORA orange |
| Deep focus | deep teal for voice and welcome |
| Main text | dark ink |
| Secondary text | muted slate |
| Status | semantic success / warning / error, never decorative |
| Border | low-contrast hairline |
| Elevation | soft shadow, no heavy glass blur behind text |

Typography: use the existing type scale. Screen title 24–28sp, section title 16–18sp, body 15–16sp, metadata 12–13sp. Use tabular numerals for time, counters and progress.

Shape: 20–24dp feature cards, 16dp standard cards, 999dp chips and pill controls. Use consistent 8dp spacing increments. Avoid stacking multiple nested cards.

## 3. Global app shell and navigation

- Keep the current route model and split-view/tablet behavior.
- Make the chat the primary destination; keep navigation compact and predictable.
- Keep account/profile, search, create, activity and settings reachable without crowding the header.
- On phones, use a compact bottom navigation or the existing platform-native navigation pattern; on tablets, preserve the adaptive rail/split view.
- Add clear selected, pressed, disabled, loading and offline states.
- Respect safe areas, keyboard insets and edge-to-edge system bars.

## 4. Screen-by-screen design

### Welcome and sign-in
- Deep teal welcome canvas with a large, friendly ALLORA A companion animation.
- Short headline and one sentence explaining that ALLORA can answer and do tasks.
- Google sign-in remains the primary sign-in path already supported by the app.
- Returning users skip onboarding; optional provider linking never blocks app startup.
- Show privacy and permission explanations before any sensitive connection or action.

### Home / chat inbox
- Calm greeting and a small companion presence state, not a large dashboard.
- Search and create remain in the header; account access stays clear.
- Each chat row: avatar, title, one-line latest activity, time, unread state.
- Use compact section headers and progressive disclosure for archived, muted and organization controls.
- Empty state: companion illustration, concise explanation, one primary “Start a chat” action.
- Loading and error states must retain retry and cached content behavior.

### Full-screen conversation
- Header: companion identity, concise activity state, model selector entry, overflow menu.
- Conversation: readable column, quiet background, message grouping, clear user/agent distinction.
- Agent activity: show meaningful stages (thinking, using a tool, waiting for approval, completed, failed) from real runtime state.
- Tool results use structured cards with explicit source/action context.
- Long-press message actions remain available; avoid persistent icon clutter.
- Composer: single rounded surface with attachment, text, model/tool context and voice entry; expand advanced controls on demand.
- Keep current message history, streaming, retry, edit, attachment, selection, paging and accessibility behavior.

### Model selection
- Three clearly labeled sections: Cloud Models, Local Models and Publik Models.
- Show provider, model name, capability/availability and cost or limit only when the app has real data.
- Publik sign-in stays optional and is requested only when a Publik model is selected.
- Preserve default model, failover, local device readiness and provider error handling.
- Do not show a model as ready until its connection is verified.

### Voice and live conversation
- Dedicated deep-teal voice stage with ALLORA companion centered.
- States: idle, requesting permission, connecting, listening, processing, speaking, interrupted, reconnecting and error.
- Real microphone-level waveform; animate from actual audio input, not a looping fake meter.
- Show live transcript and current speaker state where available.
- Support barge-in/interruption, mute, end call, route/audio device and permission recovery.
- Keep voice controls large, labeled and reachable; never rely on color alone.

### Browser and virtual computer
- Keep the live browser/computer surface prominent when a task is operating it.
- Show task goal, live state, current step and user approval requests.
- Use a compact bottom action rail for pause/resume, stop, inspect and return to chat.
- Do not fabricate browser activity or success. Clearly distinguish preview, running, waiting and completed.

### Task cards, approvals and results
- Consistent cards for tool calls, drafts, approvals, files, pages, routines and errors.
- Explain what will happen before a permissioned action; show exact target and scope.
- Destructive or financial actions require clear confirmation and a final review.
- After execution, show verified result, source and next available action.
- Keep undo/recovery visible when supported.

### ALLORA PALS
- Optional companion/animal library, not forced onboarding.
- Each Pal has a distinct name, personality, color and small set of expressive idle/reaction animations.
- User can add, switch, mute or remove Pals through a dedicated management screen.
- Pals may react to context only when the relevant feature is enabled; never expose private message content on the lock screen.
- ALLORA's A mascot remains the primary brand companion; Pals are supporting companions.

### Settings and account
- Preserve existing settings routes and capabilities.
- Group by account, appearance, language, models, voice, privacy, approvals, integrations, memory, notifications, billing and device.
- Summary first, edit second. Put rare/destructive actions in a menu or at the end of the detail screen.
- Make privacy, data sharing, memory and permissions understandable in plain language.

### Other existing surfaces
- Apply the same system to spaces, groups, bot profiles, integrations, meetings, calendar, routines, pages/artifacts, files, billing, approvals, search and organization screens.
- Reuse the same row, card, sheet, empty-state, loading, error and confirmation patterns.
- Do not remove functionality to achieve visual simplicity.

## 5. Motion and mascot system

Motion is state-driven, purposeful and interruptible. All animations must stop or simplify when Reduce Motion is enabled, when the app is backgrounded, or when the component is off-screen.

| Moment | Motion |
| --- | --- |
| App launch | A-mark draws in, orbital ring settles, companion fades/lifts into place |
| Idle | subtle breathing, occasional blink, tiny orbital drift |
| Attention | eyes/face orient toward the active surface; short non-looping acknowledgement |
| Thinking | slow orbit / gentle pulse, never an endless frantic spinner |
| Tool work | compact progress motion tied to real task state |
| Listening | waveform responds to microphone input; companion listens |
| Speaking | mouth/face cadence follows speech activity where supported |
| Interrupted | speech motion stops immediately and listening state resumes |
| Success | brief warm bounce and checkmark; no confetti overload |
| Error | motion settles; clear error and recovery action |
| Navigation | short fade/slide, preserve scroll and focus |
| Cards | spring-like expand/collapse with reduced-motion fallback |
| Pals | independent idle, play, acknowledge and rest loops with randomized pauses |

Implementation guidance:
- Reuse existing avatar-life, LogoAvatar, Reanimated and native animation infrastructure where possible.
- Add new motion only through the existing motion system; avoid parallel timers in components.
- Use real runtime/audio signals for voice and task states.
- Keep animation assets small, vector-first and licensed for redistribution.
- Never make the mascot's animation block taps, typing, scrolling or screen reader focus.

## 6. Accessibility, performance and localization

- Support VoiceOver/TalkBack labels, roles, state and logical focus order.
- Maintain contrast in light and dark themes; do not communicate status by color alone.
- Support large text, RTL, long translated strings and small phones/tablets.
- Avoid unnecessary blur, large video backgrounds and continuously running off-screen animation.
- Respect battery, thermal and low-memory devices; use static fallback artwork when needed.
- Use haptics sparingly and only for meaningful actions.

## 7. Feature-preservation checklist

The redesign is not complete unless these existing capabilities remain reachable and functional:

- Authentication, account, organizations and spaces.
- Chat history, groups, bot profiles, mentions, attachments and message actions.
- Cloud, local and Publik model selection and connection flows.
- Tool/MCP integrations, approvals, secrets and permission boundaries.
- Browser and virtual computer live cards and controls.
- Voice calls, dictation, playback, interruption and voice settings.
- Pages/artifacts, files, meetings, calendar and routines.
- Search, notifications, activity, billing and usage.
- Memory, privacy, data-sharing and security controls.
- Tablet split view, Android/iOS platform behavior, RTL and accessibility.

## 8. Implementation and acceptance gates

1. Inventory existing routes/components and map each to this system before changing behavior.
2. Build mobile-only tokens and reusable primitives; keep shared web/desktop tokens unchanged.
3. Redesign the shell, inbox and conversation first, then voice, model picker, task surfaces and remaining routes.
4. Wire every visual state to existing real state; do not add mock data.
5. Add/update component tests for state, accessibility and reduced motion.
6. Run mobile typecheck, lint and relevant tests; run the app on Android and iOS.
7. Capture before/after screenshots for common, empty, loading, error, approval and voice states; do a visual declutter pass.
8. Verify tablet, dark mode, large text, RTL and reduced motion before calling the redesign done.

## 9. Explicit non-goals

- No backend/provider replacement as part of a visual redesign.
- No removal of existing features or navigation destinations.
- No fake demo content or simulated successful task execution.
- No forced Publik account linking.
- No replacement of ALLORA's orange A identity with the reference app's mascot.

## Implementation progress (2026-12-31)

The first mobile implementation pass is committed on `design/allora-companion-experience`:
- Added `apps/mobile/lib/appearance/companion-palette.ts` with separate light/dark mobile surface values. Shared cross-platform tokens are not modified.
- Applied the companion surface palette to inbox background, header controls, selected rows, chat header surfaces, and the chat composer dock.
- Updated empty-chat suggestion chips to use soft companion surfaces and teal text.
- Refreshed the standalone welcome route to use a light mint canvas, white speech card, deep-teal copy, and ALLORA orange action while retaining its existing interactive mascot animation.
- Added palette unit coverage in `companion-palette.test.ts`.

### Remaining release gates
This branch is an implementation preview, not a completed release. The following still require implementation and verification: end-to-end consistency across every mobile route, real-device Android/iOS visual review, accessibility and reduced-motion review, full mobile test/typecheck/lint results, and screenshot comparison. Existing model, voice, computer, approval, billing, auth, and provider behavior must remain unchanged. Do not mark the redesign complete or merge until those gates pass.


### CI findings (2026-12-31)
- The repository `ci` workflow completed successfully on the previous branch head; its changed-area logic skipped the mobile test, native-computer and production/mobile-publish jobs. This is not evidence of a passing mobile test suite.
- CodeQL analysis for Actions, Python and JavaScript/TypeScript completed successfully.
- Dependency Review failed before scanning because GitHub reports that the repository Dependency Graph is not enabled. Enable it under repository Settings → Security → Code security and analysis, then rerun the Security workflow.
- Latest branch commits after that run have not yet received a fresh CI run. Re-run CI and Security on the current head before merge.
- Android/iOS device QA and the full route-by-route acceptance checklist remain outstanding.

## Browser and model access additions
- The server-side page-browser default is Obscura over its Chrome DevTools Protocol endpoint (BROWSER_CDP_URL). Obscura stealth mode is not enabled. Set BROWSER_PROVIDER=computer to force the visible computer browser.
- Obscura currently supplies the SSRF-checked page-reading path. Click/type operations intentionally fall back to the visible computer browser until the Obscura session is connected to the live screenshot/control pipeline; do not label a headless page as a live visual preview before that work is complete.
- Chat model selection exposes a Publik sign-in entry. It routes to the existing optional account connection flow; it must not block Cloud or Local model use. Once connected, Publik models appear in the cloud model catalogue.
- Local models remain device-scoped and are selected from the Local models section; download, device-fit, and storage/licence checks remain in the existing on-this-phone manager.
