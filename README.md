# Rool

A single-page file transfer app. Open Rool on both devices, choose **Send files** on one and **Receive files** on the other, then compare the safety codes.

## Offline use

Visit the app over HTTPS or localhost once and wait for **App available offline**. Use the browser's install option or Add to Home Screen. Installation is optional.

After setup you can reopen the app, choose files and enter a room code offline. Keep the tab open to retain the selection. Creating or joining a room requires internet access to the existing Cloudflare Worker and Durable Object. Files travel over WebRTC. The service worker caches only app assets. The receiver uses browser-local storage for downloads.

New links use `/?roomCode=ABCDE`. Cloudflare redirects old `/file-transfer/` links to the root and retains the query. Updates activate after all tabs running the previous version close.

## Development

Use a current Node.js 24 release and npm.

```sh
npm ci
npm run build
npm test
npm run preview
```

The build compiles TypeScript into `public/dist` and generates `public/sw.js` from the app files and `scripts/service-worker.js`. Commit the generated files with their source. Preview and deploy scripts rebuild first. The transfer client still uses the existing hosted Cloudflare signaling endpoints.

To check offline support, load the app once, go offline in browser developer tools and reload. Confirm file selection and code entry work, pairing is disabled, and reconnecting restores the room buttons. Test a full transfer with two connected devices before release.
