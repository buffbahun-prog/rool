# Rool contributor guide for AI agents

Read this first when starting a session. It applies to the whole repository. Use the current user request to set scope. Check the actual branch, source and tests before relying on a historical observation.

## Start here

1. Run `git status -sb` and `git log -5 --oneline`. Check the PR base and any work already in progress. Preserve unrelated edits.
2. Find the feature in the map below. Read its section in [README.md](README.md) and the nearest tests. For design work, read the [usability review](docs/ux-review.md).
3. Describe the intended experience on **each device**. Reproduce the problem or establish the current behavior before editing.
4. Make a focused change, test it, inspect the diff and follow the delivery checklist below. Do not assume a prior chat, local branch or open PR has shipped.

## Product direction

Rool is a browser app and installable PWA for connecting personal devices. It started with fast file transfer, then added temporary chat and clipboard sharing, phone-controlled games and offline audio experiments. Files is the default. Chat and Games have their own navigation. Keep diagnostics and unusual transfer methods easy to find without competing with the everyday actions.

**UX comes first across the entire app.** A person should know which device to use, what to do next, what happened and how to recover. Keep the reliable everyday path working as experimental features evolve. The owner prefers working changes delivered through GitHub PRs, with a brief explanation of what changed and what still needs device testing.

## Core design principles

- **Keep personal content on the devices.** The Cloudflare Worker and Durable Object create rooms and exchange connection details. The room stores an existence flag and handles signaling metadata. Files and chat messages travel between peers. Keep payloads, drafts, keys and invitation URLs out of backend storage, logs and app caches.
- **Separate pairing from transport.** A link, code or sound exchange introduces peers. WebRTC must still find a working route and open a channel. Keep audio-specific logic out of regular room transfers. Preserve the distinction between canceling an invitation and closing a signaling socket after success.
- **Protect correctness before optimizing throughput.** Preserve encryption, safety comparison, backpressure, chunk tracking, integrity checks and retries. Keep the original ordered channel usable when extra paths fail. Measure through receiver verification in both directions on the same devices and network.
- **Design for interruption.** A permission prompt, locked phone, background tab or lost network can interrupt either participant. Bound waits. Stop timers, listeners, tracks and obsolete connections on cancel or retry. Ignore stale replies. Respect manual pauses during recovery.
- **Keep the app available offline.** Bundle fonts, audio, workers and lazy modules locally. Cache app assets only. Let existing tabs finish before a service worker update activates. Check both devices are running compatible builds when changing a protocol.

## Interaction and visual design

- **One clear next action.** Lead with the task in everyday language. Keep technical explanations in Help or diagnostics. Before adding a label, setting, confirmation or screen, ask which mistake it prevents or decision it helps someone make.
- **Show both roles.** Explain what happens here and what the other device needs to do. A game host displays the court. A phone steers and votes to start. If one player is missing, identify that player.
- **Reduce typing and memory load.** Accept codes and matching full links, including paste and autofill. Prefill invitations and let the person choose to join. Distinguish five-character invitation codes from safety numbers. Explain mismatches beside the input.
- **Make status honest.** “Connecting” needs an exit and a recovery path. “Verified” means the file passed its check. “Download requested” means the browser was asked to save it. Sound playback alone cannot confirm receipt.
- **Preserve user effort.** Editing an invitation keeps selected files. Put batch actions within reach. Warn before losing unsaved work. Explain whether an action affects one device or both. Explain microphone and motion access at the point of use and offer alternatives where possible.
- **Keep the visual identity.** Retain the original Rool mark, night skyline, warm red, off-white and dark panels. Use the tokens in `public/style.css`. Reserve skewed Anton for display text, system type for instructions and monospace for codes. Let the artwork support the task. Keep the visual hierarchy clear when the keyboard opens or text wraps.
- **Make controls accessible.** Use semantic controls, visible keyboard focus, meaningful labels and live status messages. Do not rely on color, sound, motion or vibration alone. Check narrow portrait screens, landscape controllers, laptop layouts, touch input and reduced motion.

## Feature map

The client is strict TypeScript with native DOM APIs. Paths in the last column are relative to [src/file-transfer/src/](src/file-transfer/src/) unless marked otherwise.

| Area | Route or entry | Start reading |
| --- | --- | --- |
| Shell and invitations | `/`, query-based navigation | `entry.ts`, `invitation.ts`, `pwa.ts`, root `public/index.html` and `public/style.css` |
| File selection, pairing, progress and saving | `/?receive`, `/?roomCode=ABCDE` | `index.ts`, `types.ts` |
| Encrypted peer transfer | Shared by several features | `core/peer-transfer.ts`, `core/workers/index.worker.ts`, `crypto/`, `core/channel-sender.ts`, `core/parallel.ts`, `core/recovery.ts`, `core/webrtc.ts` |
| Chat and clipboard | `/?clipboard`, `/?clipboard&roomCode=ABCDE` | `clipboard.ts`, `chat.ts`, `core/clipboard-link.ts` |
| Games and controllers | `/?games`, legacy `/?rally`, `/?rally&pad=ABCDE` | `game/index.ts`, `host.ts`, `link.ts`, `ready.ts` and `feedback.ts` inside `game/` |
| Tilt and Orbit Rally | Games menu | `game/engine.ts`, `game/court.ts`, `game/orbit.ts`, `game/globe.ts`, `game/camera.ts` |
| Pair by sound | Send files or Receive files | `sound/dialog.ts`, `sound/pair.ts`, `sound/readiness.ts`, `sound/description.ts` |
| Share by sound | `/?sound` | `sound/index.ts`, `sound/packet.ts`, shared `sound/codec.ts`, root `public/assets/sound-input.js` |
| Speed tests | `/?benchmark` | `benchmark/index.ts`, `benchmark/probe.ts`, `benchmark/transport.ts`, `benchmark/local.worker.ts` |

Server entry points are [workers/index.ts](workers/index.ts) and [workers/room.ts](workers/room.ts). The `ROOMS` binding is in [wrangler.jsonc](wrangler.jsonc). Client signaling lives in [src/file-transfer/ws/](src/file-transfer/ws/). The existing filename is `reciever-ws.ts`. Search the actual spelling before renaming symbols or changing wire messages.

## Behavior to preserve

| Method | Requirements | What crosses the link |
| --- | --- | --- |
| Regular file room | Internet for room creation, joining and recovery | Worker signaling, STUN-assisted WebRTC, encrypted peer file data |
| Pair by sound | Cached app or loaded page, nearby devices with speakers and microphones, reachable shared Wi-Fi | Sound exchanges readiness and connection descriptions. One local WebRTC connection carries encrypted files. No external ICE servers or room service. |
| Share by sound | Nearby speaker and microphone, no network necessary after loading | Sound carries the unencrypted text or file itself, up to 4 KB. Anyone nearby may capture it. |

- **Files.** Normal transfers of at least 16 MiB can negotiate up to four peer connections. The original channel carries control traffic. Small transfers, sound pairing and benchmarks follow different paths. Normal background recovery requires the original live sessions and keys. Reload or OS eviction requires new pairing.
- **Sound.** Either device can start file pairing. The sender repeats a short invitation for up to 90 seconds and waits for a matching reply before sending the offer. Both people compare safety numbers. Direct sound sharing still requires the receiver to listen first.
- **Connection debugging.** A valid audio exchange with zero ICE replies happened during earlier tests. A successful online run used server-reflexive candidates. Neither result proves a particular firewall or NAT cause. Compare matching attempts on both devices. Separate decoding, description application, ICE checks, channel opening and verification. Local SDP still includes gathered candidates even with `iceServers: []`.
- **Chat.** Two devices, temporary in-memory messages, bidirectional copy and paste. Typing indicators never send draft contents. Clear affects one device. Leave ends the connected chat on both. Keep delivery feedback distinct from a read receipt.
- **Games.** The laptop owns physics and rendering. Each landscape phone has its own code, tilt or touch control and optional feedback. Both players vote to start, resume and replay in Versus. In Orbit, only the defending hemisphere can miss. Repeat contacts on the returning side bounce automatically. Preserve the gold target, camera readability and varied return angles.
- **Evidence.** The [ten-agent review](docs/ux-review.md) records qualitative browser walkthroughs. Some flows used simulated peer transport. Treat the observations as design leads and verify hardware-dependent behavior separately.

## Build, verify and deliver

Use Node.js 24 and npm from the repository root. On a fresh checkout, run `npm ci`. Then run the following for app changes.

```sh
npm run build
npm test
npm run preview
```

- Build before testing. Many tests import compiled files. The build replaces `public/dist/`, fixes import paths and generates `public/sw.js` from `scripts/service-worker.js` and the asset list. Change source files and commit the regenerated output with them. A docs-only edit should leave app output unchanged.
- Preview runs Wrangler with local room support. A static file server cannot exercise room signaling. Use HTTPS or localhost for secure-context features. Use synthetic files and disposable rooms.
- Run the relevant tests in `tests/` and the full suite. Check happy paths, incorrect input, denial, cancellation on either side, retry and interrupted sessions. For transfers compare the downloaded bytes. For PWA changes, load online, wait for offline readiness, reload offline and reconnect. For games test Solo and Versus. For sound pairing test both starting orders.
- Inspect `git diff --check`, status and the staged diff. Open a focused PR against the current base. Explain user-visible changes, compatibility, tests, assumptions and unverified cases. Distinguish simulated transport from real devices. Leave merge and deployment to the owner unless requested.
- Update this guide and the README when behavior, routes, conventions or commands change. Record enduring decisions here. Keep temporary debugging logs, personal IP addresses and real session details out of the repository.
