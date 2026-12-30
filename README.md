# Rool

A single-page file transfer app. Open Rool on both devices, choose **Send files** on one and **Receive files** on the other, then compare the safety codes.

## Offline use

Visit the app over HTTPS or localhost once and wait for **App available offline**. Use the browser's install option or Add to Home Screen. Installation is optional.

After setup you can reopen the app, choose files and enter a room code offline. Keep the tab open to retain the selection. Creating or joining a room requires internet access to the existing Cloudflare Worker and Durable Object. Files travel over WebRTC. The service worker caches only app assets. The receiver uses browser-local storage for downloads.

New links use `/?roomCode=ABCDE`. Cloudflare redirects old `/file-transfer/` links to the root and retains the query. Updates activate after all tabs running the previous version close.

## Pause and recovery

Either device can pause an individual file or the whole transfer. Resume each pause on the device that requested it. Chunks already on the wire can still arrive.

Hiding an active transfer suspends the sender. Reopen the same tab or app on both devices with internet access. They rejoin the same Durable Object room and negotiate a new WebRTC channel using signed connection descriptions. The transfer keeps its workers and received-chunk bitmap, then checks for missing chunks before verification. Manual pauses stay in effect.

Both devices must have this version. Recovery requires the original running sessions, including their in-memory keys. A reload, force-quit or OS eviction requires pairing again. Use **End session** to leave a transfer if the other device cannot return.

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

Open **Speed test** under Send and Receive, or navigate to `/?benchmark`. Pick 8, 32 or 64 MiB. Samples are generated in the browser. No personal files are needed. Keep both screens open. Hiding the page cancels a test, and each run times out after ten minutes.

- **Test this device** works offline after the app is cached. A worker times each operation separately. Generated file reads use 8 MiB slices. SHA-256 and AES-GCM process the same amount of data in memory using Rool's implementations. Browser storage writes use 128 KiB chunks and include closing the writable. The subsequent read can benefit from browser or OS caching.
- **Host a test** on one device. On the other, open Speed test, enter the host's room code and choose **Join test**. Compare the safety codes before confirming on both devices. Pairing uses the existing signaling service. Two passes each send the host's selected size plus protocol overhead.
- The host measures raw ordered WebRTC until the receiver acknowledges all bytes. The second pass starts before file metadata and ends when the host receives confirmation of the receiver's SHA-256 check. This includes worker startup, encryption, transfer, decryption, storage and verification. Pairing and saving to Downloads are excluded. Both screens show the same host timings.

Peak send queue measures the channel's buffered bytes after sends in each pass. Page JS heap is sampled every 100 ms where supported. It excludes worker and native allocations and is only an estimate. **Save JSON** exports local results without room codes, addresses or file names. Missing metrics are null.

For comparisons, use the same devices, direction, network and size. Run three times and compare medians. A large gap between raw and verified speeds suggests looking at the file pipeline. Check local results on both devices. The individual stages can overlap, so adding their times will not predict total throughput.
