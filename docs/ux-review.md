# Rool usability review

Ten independent AI reviewers explored the app through the browser without reading the implementation. Each started with a different everyday task. These are qualitative observations, not interviews or estimates of how often real users encounter an issue.

The reviewers used laptop and phone viewports, fictional text and files, a local room service and, for later steps, a simulated peer transport. Direct WebRTC stalled in this environment, so that stall was useful for evaluating recovery, but cannot establish a cause or a production failure rate. Coverage varied by reviewer. Physical motion, vibration, microphone pickup, speaker quality, reconnecting across real networks and mobile OS downloads still need device tests.

## What each reviewer found

| Reviewer | What worked | Friction and design response |
| --- | --- | --- |
| 1 · First-time receiver | Large actions and lowercase codes | Invitation and safety codes seemed interchangeable. The receiver now sees what to expect before joining. |
| 2 · Laptop photo sender | Both main actions fit on the screen | Cancel discarded a selection. Edit files now keeps it. Rool also flags possible duplicates without deleting anything. |
| 3 · Privacy-conscious phone user | Microphone status and the sound privacy warning | Help pointed to a hidden action. Direct sound sharing is accessible online and offline. Missing, busy and blocked microphone messages differ. |
| 4 · Game host | Player colors and Orbit camera controls | Phones had joined but the host still asked players to pair. It now distinguishes missing phones, control choice and votes. |
| 5 · Notes between devices | Multiline text, emoji, delivery and manual clipboard fallback | Full links could be truncated during form fill. Inputs now validate the whole invitation and explain wrong destinations. Chat keeps its name through exit. |
| 6 · Keyboard and narrow screen | Visible focus and keyboard navigation | Invalid short codes lacked visible feedback. Game link controls now include player names and music remembers its setting. |
| 7 · Batch transfer | Selected downloads matched the originals | Saving required scrolling to the end. A sticky tray includes a count and selection controls. Rows distinguish verification from a download request. |
| 8 · Two-player games | The Orbit target and shared replay worked | Only the laptop could pause. Either phone can now pause, with both players confirming resume. Changing games still requires fresh pairing. |
| 9 · Returning user | Fast entry and delivery receipts | Browser Back could silently end chat. Rool requests the browser’s leave warning during a live chat. Browsers control whether it appears. |
| 10 · Multilingual family member | A Spanish file and matching numbers worked | Save lacked feedback. The app now points users to downloads and provides Save again. Setup and help use simpler language. |

## Design decisions

- Keep Files, Chat and Games, the skyline, strong action contrast, keyboard focus and the six-digit safety comparison. Make the device roles visible before a game starts.
- Put the next action by the thing it affects. Show input errors beside the code, keep the save controls near the viewport edge, and identify who still needs to start or resume.
- Preserve work on a failed invitation. An explicit cancellation can notify the other browser while signaling is connected. A closed tab or dropped network might send nothing, so waits are bounded.
- Separate sound pairing on Wi-Fi from broadcasting a small unencrypted item directly through the speaker. The latter still needs a listener first.
- Show what the browser actually knows. Download requested does not mean a file reached disk. Device benchmark results describe local operations separately from network throughput.

## Follow-up device checks

Use an installed phone PWA and a laptop, then add a second phone for Versus. Try a permission denial followed by a grant, both sound pairing orders, switching apps mid-transfer, blocked multiple downloads, rotation, tilt, pause and replay. Check the save tray with a screen reader and a large text setting. Reusing controllers across different games and photo thumbnails remain follow-up ideas.
