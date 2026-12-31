# Rool

Rool connects devices for **Files**, **Chat** and **Games**. Sound Lab, Speed test and Help are in the footer.

## Files

Choose **Send files** or drag files onto that button. Review the selection and choose **Create link and code**. On the other device, open the link or choose **Receive files** and enter the code. Compare the safety codes before confirming on both devices. Save verified files before leaving. For multiple files, use **Save selected** or save them individually if your browser blocks multiple downloads.

## Chat & clipboard

Open **Chat** or visit `/?clipboard`. Create a private two-device room. **Copy link** copies an invitation such as `/?clipboard&roomCode=ABCDE`. **Share link** opens the device share sheet when available. The invitation fills in the code. The guest chooses **Join chat** and both people confirm matching safety numbers. A file transfer link still uses `/?roomCode=ABCDE`.

Type or paste at the bottom and press Send or Enter. Shift+Enter adds a line break. Every bubble has a local timestamp and a Copy button. Delivered means the other page received the message. Concurrent messages use a shared logical order with the host first on ties. The typing indicator uses encrypted start and stop signals without draft text. It expires automatically.

Messages are limited to 48 KiB of UTF-8 text and use AES-GCM over WebRTC. The thread lives only in memory. Clear removes the local conversation and draft. Leave ends the connected session and clears both pages. Neither action erases text copied to the system clipboard. Temporary reconnects keep the thread. Reloading requires a new session.

## Offline use

Visit the app over HTTPS or localhost once and wait for **App available offline**. Use the browser's install option or Add to Home Screen. Installation is optional.

After setup you can reopen the app, choose files and enter a room code offline. Keep the tab open to retain the selection. Creating or joining a room requires internet access to the existing Cloudflare Worker and Durable Object. Files travel over WebRTC. The service worker caches only app assets. The receiver uses browser-local storage for downloads.

New links use `/?roomCode=ABCDE`. Cloudflare redirects old `/file-transfer/` links to the root and retains the query. Updates activate after all tabs running the previous version close.

## Troubleshoot file pairing

Compare the six-character builds beside **App available offline**. If an update is waiting, finish active transfers, close all Rool tabs and installed windows, then reopen online. When pairing stalls, expand **Connection details** on both devices. A route accepted by the browser may still be unreachable. Compare checks sent, replies and incoming checks. Counts are peak observations and may miss brief attempts. Reports omit addresses, room codes and file names.

If checks go unanswered, allow local network access if prompted. Try a regular code again with the laptop on the phone’s hotspot to isolate the original Wi-Fi network. For sound pairing you can also try the manual Wi-Fi address option.

## Pair files by sound (experimental)

After both devices have cached this version, join the same private Wi-Fi. The router can be disconnected from the internet. Keep both screens awake, disconnect headphones and place the devices about 20 cm apart at moderate speaker volume.

1. On the receiver choose **Receive files → Pair by sound → Start listening**. Allow microphone access. Wait for **Listening**.
2. On the sender choose **Send files**, select files and choose **Pair by sound → Start pairing**. Allow microphone access. The receiver replies automatically. Both devices use their microphones and speakers.
3. Compare the safety codes in person. Confirm on each device only if they match. Save verified files as usual.

If either device times out, restart on the receiver first. Try **Use audible tones** on the sender at low volume. The receiver replies in the same band. High-frequency tones can also be audible. Nearby microphones can capture setup information including local addresses. Avoid pairing in public. Microphones stop after signaling, on cancellation or timeout, or when the pairing screen is hidden.

Update both devices before pairing. Older builds may reject the new route types. Only selecting **Pair by sound** loads the file-pairing codec. Regular rooms exchange the original JSON descriptions and candidates through the Durable Object, with queued candidates applied before the answer.

While online, sound pairing uses the same STUN configuration as regular transfers. Nearby microphones can capture local and public addresses. Select **Local network only** on both devices to disable external ICE servers and limit pairing to local routes. This mode is automatic when the browser reports offline. Both modes exchange signaling by sound without a room server.

Sound pairing uses the regular offer, answer and ICE handlers. It encodes the data-channel description and supported UDP and TCP host routes, plus server-reflexive routes in standard mode. It batches candidates after gathering finishes or the deadline expires (10 seconds). It preserves candidate priority, foundation and extensions. Each direction uses up to eight numbered 140-byte frames with an attempt ID, error correction and a checksum. Wait for all parts. If a part is missed, restart on both devices. Oversized messages fail explicitly instead of silently dropping routes. Wi-Fi checks start after the audio reply finishes. A direct route is required. Isolated guest Wi-Fi, filtered mDNS or unavailable local candidates can prevent a connection. Only signaling uses sound. Primary and parallel channels follow the same network setting. Files follow the regular encrypted transfer and verification path. If the link drops, start a new pairing. Cloud room recovery is unavailable in this mode. Chat and games still use online signaling.

Local-only pairing combines duplicate endpoints from SDP and ICE events. Sent and Received count distinct endpoints by transport and address type. If both sides report checks sent but no incoming checks or replies, try the same local-only test with the laptop connected to the phone’s hotspot.

If the sender reaches the Wi-Fi check, it decoded the reply. Open **Connection details** on each device to see which step failed. The report contains counts and connection states without addresses or credentials. If local names cannot resolve, choose **Try a Wi-Fi address** on one device and enter the other device’s private IPv4 address from its Wi-Fi settings. Restart the receiver first. The hint is used locally with the ports sent by the other device. It does not change the safety check or override network isolation.

## Sound Lab

Open **Sound Lab** in the footer or visit `/?sound` on both devices. Once both have cached this version, you can test in airplane mode. This experiment broadcasts short unencrypted text to nearby microphones. Avoid private information. Existing room setup and WebRTC signaling are unchanged.

1. Place the devices about 20 cm apart. Use built-in speakers and moderate volume.
2. On the receiver choose **Start listening**, grant microphone permission and wait for **Mic on**.
3. On the sender choose **Send** and tap **Send sound**. Check the other screen for the exact text. The sender cannot confirm receipt.
4. If nothing arrives, try **Use audible tones** at low volume. The receiver accepts either mode. Reverse roles to check both directions.

Listening ends after one valid message, 30 seconds, Stop, switching modes or leaving the page. Audio is processed locally without saving recordings. Test messages have a 64-byte UTF-8 limit.

### Comparing devices

For consistent results, start a fresh page for each combination of device direction, tone mode, distance and noise level. Try ten listens with one send each. Let failed listens time out. Repeat at 20 cm, 50 cm and 1 m in quiet and noisy rooms. **Test details** shows in-memory counts, digital frequency band peaks, nominal signal duration and payload throughput. Success measures completed listening windows, excluding cancellations. It cannot count undetected individual sends. Peak readings depend on the microphone and processing.

The bundled [ggwave 0.4.0](https://www.npmjs.com/package/ggwave/v/0.4.0) browser build in `public/assets/ggwave.js` includes WebAssembly and Reed–Solomon error correction. See `ggwave-LICENSE.txt`. The default high band is approximately 15–19.5 kHz and may be audible. The fallback is approximately 1.9–6.4 kHz. Rool validates the frame version and CRC32 before displaying plain text. Microphone access requires HTTPS or localhost and AudioWorklet support.

## Pause and recovery

Either device can pause an individual file or the whole transfer. Resume each pause on the device that requested it. Chunks already on the wire can still arrive.

For room-code transfers, hiding an active transfer suspends the sender. Reopen the same tab or app on both devices with internet access. They rejoin the same Durable Object room and negotiate a new WebRTC channel using signed connection descriptions. The transfer keeps its workers and received-chunk bitmap, then checks for missing chunks before verification. Manual pauses stay in effect.

Both devices must have this version. Recovery requires the original running sessions, including their in-memory keys. A reload, force-quit or OS eviction requires pairing again. Use **End transfer** to leave a transfer if the other device cannot return.

## Development

Use a current Node.js 24 release and npm.

```sh
npm ci
npm run build
npm test
npm run preview
```

The build compiles TypeScript into `public/dist` and generates `public/sw.js` from the app files and `scripts/service-worker.js`. Commit the generated files with their source. Preview and deploy scripts rebuild first. Both initial and recovery signaling use the Cloudflare Worker on the app origin.

To check offline support, load the app once, go offline in browser developer tools and reload. Confirm file selection and code entry work, pairing is disabled, and reconnecting restores the room buttons. Test a full transfer with two connected devices before release.

## Speed test

Open **Speed test** in the footer, or navigate to `/?benchmark`. Pick 8, 32 or 64 MiB. Samples are generated in the browser. No personal files are needed. Keep both screens open. Hiding the page cancels a test, and each run times out after ten minutes.

- **This device** works offline after the app is cached. A worker times each operation separately. Generated file reads use 8 MiB slices. SHA-256 and AES-GCM process the same amount of data in memory using Rool's implementations. Browser storage writes use 128 KiB chunks and include closing the writable. The subsequent read can benefit from browser or OS caching.
- Choose **File transfer** on both devices and select **Create test room** on one. On the other, open Speed test, enter the host's room code and choose **Join test**. Compare the safety codes before confirming on both devices. Pairing uses the existing signaling service. Two passes each send the host's selected size plus protocol overhead.
- The host measures raw ordered WebRTC until the receiver acknowledges all bytes. The second pass starts before file metadata and ends when the host receives confirmation of the receiver's SHA-256 check. This includes worker startup, encryption, transfer, decryption, storage and verification. Pairing and saving to Downloads are excluded. Both screens show the same host timings.

Peak send queue measures the channel's buffered bytes after sends in each pass. Page JS heap is sampled every 100 ms where supported. It excludes worker and native allocations and is only an estimate. **Save JSON** exports local results without room codes, addresses or file names. Missing metrics are null.

For comparisons, use the same devices, direction, network and size. Run three times and compare medians. A large gap between raw and verified speeds suggests looking at the file pipeline. Check local results on both devices. The individual stages can overlap, so adding their times will not predict total throughput.

## Network diagnostics (V2)

Open Speed test and choose **Network diagnostics** on **both** devices. Host on the laptop and join on the phone. Confirm the safety codes and leave both screens awake. The guest sends automatically on reverse passes. Save JSON on either device to get results for both directions. Each export describes that device's own ICE paths and control-channel latency.

This optional transport test uses fixed sizes independent of the ordinary sample selector. It sends up to 1,816 MiB of generated payload plus overhead across both directions. Use an unmetered network. Allow several minutes. A stalled pass times out after 90 seconds and the whole diagnostic session after 30 minutes. Cancel to stop early and export completed passes.

- The baseline uses one ordered data channel on one connection, an 8 MiB send buffer and the largest supported chunk among 16, 32, 64 and 128 KiB. Higher unsupported sizes are omitted.
- Change one parameter per comparison. Try the other supported chunks, 1/2/4/16 MiB aggregate buffers, 2/4/8 channels or 2/4 peer connections. Each direction gets three 20 MiB passes per setting in rotating order. The table shows medians of completed runs.
- Finish with one baseline pass per direction, sending for up to 15 seconds or 128 MiB, then draining the queue. The graph shows recent receive rates sampled at roughly half-second intervals, using whole-pass rates for shorter passes.
- A separate confirmed WebRTC channel coordinates the test. Sender timing ends when the receiver acknowledges all data lanes. Setup, file processing and disk I/O are excluded. Control RTT is the median of five idle ping round trips. Selected candidate types, protocol and ICE RTT depend on browser stats availability. Exports omit SDP, IP addresses and room codes.

For an independent LAN reference, run `iperf3 -s` on the laptop on a trusted private network. Use an iperf3 client on the phone with the laptop's LAN address. Run `iperf3 -c LAPTOP_LAN_IP -t 15` for phone to laptop and repeat with `-R` for laptop to phone. Stop the server after testing. Divide Mbps by 8.388608 for MiB/s. TCP and WebRTC can perform differently, so compare repeated runs under the same conditions.

## Parallel file transfers

Normal transfers totaling at least 16 MiB can use up to four WebRTC peer connections automatically. The receiver advertises support in the metadata acknowledgement. Smaller transfers and older senders or receivers keep the original single path. The cutoff is a starting heuristic to avoid setup costs on small files.

Rool starts sending immediately on the original connection. It negotiates three additional ordered channels on separate connections through the existing encrypted WebRTC channel. Control messages stay on the original connection. File workers still encrypt 128 KiB chunks and verify the completed file. The sender chooses the least buffered open channel for each chunk, rotates ties and shares an approximately 8 MiB queue budget. This responds to congestion without running a speed test first.

At the end of each file, extra channels acknowledge an ordered marker before the receiver checks for missing chunks. Failed paths drop out. Missing chunks retry on the original connection. After background recovery, the app negotiates fresh paths once pause states are synchronized.

Only normal file transfers use this scheduler. The original speed test retains its single-connection reference, and Network diagnostics still tests fixed configurations. To compare production performance, time the same large file through receiver verification in both directions on the same devices. Parallelism may increase CPU and battery use, and improvements depend on the network.

## Orbit Rally

The host plays **Eclipse** during countdown and play. Use **Music on** to mute the soundtrack.

The laptop shows one globe. **Auto camera** frames each incoming return and settles before contact. Choose **Classic view** for the fixed camera, **High angle** or **Low angle** to see the poles, or drag the court to orbit manually. Select Auto camera to resume automatic framing. Reduced-motion users start in Classic view.

The gold curve follows the sphere from the defending paddle to the target. Follow the movement arrow beside the globe using the same axes as the phone. Hold position when the target turns green. The pale dashed line shows ball flight, the shrinking ring shows time to contact and a ripple marks impact. A pale blue ring indicates an automatic bounce.

Open **Games** and choose Solo or Versus on the Orbit Rally card. Connect each phone with its player code or invitation link. Turn the phone sideways, choose tilt or touch, then tap **Start game** on each phone. The same confirmation applies to rematches and resuming.

- P1 defends the lower hemisphere and P2 defends the upper hemisphere. In Solo the top acts as an automatic reflector.
- Tilt sideways and forward or back, or drag inside the circular map. The center is your pole and the rim is the equator. Both phones use the same orientation as the two maps on the laptop. Cover the gold dot until it turns green and hold there until impact.
- The laptop calculates a 3D sphere intersection at each contact. The paddle is a spherical cap with a 22.5° angular radius. Center the gold dot for a clean reflection. Catch it near the right edge to send the ball farther right, or use any other edge to steer that way. Each save adds a little variation. If a return would land near your previous save, the game adjusts the launch angle at impact to give you a new target. This includes the automatic wall bounces in Solo. Serves start off-center and successful returns increase speed.
- After a return, any number of contacts on the same side bounce automatically. Only surface contact on the defending side can cause a miss. An exact equator contact belongs to the defender. The dashed line points to the next bounce, while the controller forecasts the next required return.

## Tilt Rally

Open **Games** on the laptop or visit `/?games`. Existing `/?rally` links still work. Choose **Solo** for one phone or **Versus** for two. Each paddle has its own five-character code. Open Games on each phone and enter the matching code, or use **Copy link** on the laptop and open that invitation on the phone. Keep the codes private. A controller code grants control of one paddle only.

The host plays an original electronic loop during countdown and play. Use **Music on** to mute it. Each phone plays a short ping and vibrates when its own paddle returns the ball. Only the player who misses gets the falling tone and double buzz. Sound and vibration are independent controller settings. Vibration requires browser and device support.

Turn the phone sideways in either direction and hold it nearly flat with the screen facing up. Enable auto-rotate or use **Open in landscape** where supported. Tap **Enable tilt** and allow orientation access if prompted. Tilt left or right to move across the court. Use **Recenter** to reset neutral, or use the slider if motion is unavailable. Tap **Start game** on the phone. In Versus, both phones must confirm before each countdown, including **Play again** and **Resume**. The laptop can pause the rally.

- **Solo** controls the bottom paddle. The far wall always returns the ball. Try to beat your best rally before missing a return.
- **Versus** gives P1 the bottom paddle and P2 the top. Both players tilt in the direction they want the paddle to move on the laptop. The first miss loses. Tap **Play again** on both phones for a rematch.
- The laptop simulates the ball and paddles at 120 fixed steps per second. Hits accelerate the ball up to a speed cap. The contact point and paddle movement affect the return angle.
- Each phone sends a calibrated tilt angle or touch position over a dedicated WebRTC data channel. The existing room service handles pairing. Internet is required to pair, and phone motion access requires a supported browser and secure context. Keep the screens awake. If a controller stops responding the laptop pauses. Return to the controller and resume, or select **New code** or **Replace** to pair just that player again.
