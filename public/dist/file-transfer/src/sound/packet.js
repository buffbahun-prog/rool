import { bytes, checksum } from "./codec.js";
export const limit = 4096;
export const nameLimit = 255;
export const gapMs = 400;
const chunk = 124;
const group = 4;
const maxBody = 1 + nameLimit + limit;
export function estimate(size) {
    const count = Math.ceil(size / chunk);
    const extra = Math.floor(count / group) + Number(count % group > 1);
    return Math.ceil((count + extra - 1) * (5 + gapMs / 1000) + 1.4 + (size - 1) % chunk * .03);
}
function xor(target, part) {
    for (let i = 0; i < part.length; i++)
        target[i] ^= part[i];
}
// Name length zero denotes UTF-8 text. Binary files include their UTF-8 name.
// Each frame carries version, index, body length, nonce, body CRC and frame CRC.
// Checksums detect transmission errors, not malicious senders.
export function frames(payload) {
    const name = "name" in payload ? bytes(payload.name) : new Uint8Array();
    const data = "data" in payload ? payload.data : bytes(payload.text);
    if (data.length > limit || name.length > nameLimit ||
        ("text" in payload ? !payload.text.trim() : !name.length))
        throw new RangeError("Invalid payload");
    const body = new Uint8Array(1 + name.length + data.length);
    body[0] = name.length;
    body.set(name, 1);
    body.set(data, 1 + name.length);
    const count = Math.ceil(body.length / chunk);
    const nonce = crypto.getRandomValues(new Uint16Array(1))[0];
    const crc = checksum(body);
    const packets = [];
    function push(index, part) {
        const frame = new Uint8Array(16 + part.length);
        frame.set([82, 76, 2, index]);
        const view = new DataView(frame.buffer);
        view.setUint16(4, body.length);
        view.setUint16(6, nonce);
        view.setUint32(8, crc);
        frame.set(part, 12);
        view.setUint32(frame.length - 4, checksum(frame.subarray(0, -4)));
        packets.push(frame);
    }
    for (let start = 0; start < count; start += group) {
        const end = Math.min(start + group, count);
        const parity = new Uint8Array(chunk);
        for (let i = start; i < end; i++) {
            const part = body.subarray(i * chunk, (i + 1) * chunk);
            push(i, part);
            xor(parity, part);
        }
        if (end - start > 1)
            push(count + start / group, parity);
    }
    return packets;
}
export function reader(progress) {
    let transfer = "";
    const parts = new Map();
    const parity = new Map();
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    return (frame) => {
        if (frame.length < 17 || frame.length > 140 || frame[0] !== 82 || frame[1] !== 76 || frame[2] !== 2)
            return;
        const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
        const index = frame[3], size = view.getUint16(4), crc = view.getUint32(8);
        const key = [size, view.getUint16(6), crc].join("-");
        if (size < 2 || size > maxBody || (transfer && transfer !== key) ||
            view.getUint32(frame.length - 4) !== checksum(frame.subarray(0, -4)))
            return;
        const total = Math.ceil(size / chunk);
        const check = index >= total;
        const start = check ? (index - total) * group : Math.floor(index / group) * group;
        const end = Math.min(start + group, total);
        const length = (i) => Math.min(chunk, size - i * chunk);
        if (check ? end - start < 2 || parity.has(start) || frame.length !== chunk + 16 :
            parts.has(index) || frame.length !== length(index) + 16)
            return;
        transfer = key;
        const data = frame.slice(12, -4);
        if (check)
            parity.set(start, data);
        else
            parts.set(index, data);
        // Recover a missing data frame even when parity arrived out of order.
        const recovery = parity.get(start);
        if (recovery) {
            const missing = [];
            for (let i = start; i < end; i++)
                if (!parts.has(i))
                    missing.push(i);
            if (missing.length === 1) {
                const recovered = recovery.slice();
                for (let i = start; i < end; i++)
                    if (parts.has(i))
                        xor(recovered, parts.get(i));
                parts.set(missing[0], recovered.slice(0, length(missing[0])));
            }
        }
        progress(parts.size, total);
        if (parts.size !== total)
            return;
        const body = new Uint8Array(size);
        for (const [i, part] of parts)
            body.set(part, i * chunk);
        if (checksum(body) !== crc || body[0] + 1 > size || size - body[0] - 1 > limit)
            throw new Error("Invalid payload");
        const content = body.slice(body[0] + 1);
        if (!body[0]) {
            const text = decoder.decode(content);
            if (!text.trim())
                throw new Error("Empty text");
            return { text };
        }
        const name = decoder.decode(body.subarray(1, 1 + body[0]))
            .replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "_")
            .replace(/^\.+/, "").trim();
        return { name: name || "received.bin", data: content };
    };
}
