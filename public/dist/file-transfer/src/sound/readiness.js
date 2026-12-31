import { checksum } from "./codec.js";
// Distinct from both the R5 description frames and direct sound messages.
// Only a random attempt ID and tone mode are exchanged during discovery.
export function beacon(session, audible, ready) {
    const frame = new Uint8Array(11);
    frame.set([82, 72, Number(ready) | Number(audible) << 1]);
    const view = new DataView(frame.buffer);
    view.setUint32(3, session);
    view.setUint32(7, checksum(frame.subarray(0, 7)));
    return frame;
}
export function readBeacon(frame) {
    if (frame.length !== 11 || frame[0] !== 82 || frame[1] !== 72 || frame[2] > 3)
        return;
    const view = new DataView(frame.buffer, frame.byteOffset, frame.length);
    if (view.getUint32(7) !== checksum(frame.subarray(0, 7)))
        return;
    return { session: view.getUint32(3), ready: Boolean(frame[2] & 1), audible: Boolean(frame[2] & 2) };
}
