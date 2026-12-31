import { checksum } from "./codec.js";
// Wire version 5. Dictionary substitutions preserve the browser's line order,
// optional attributes, ICE foundation, priority and extensions verbatim.
const tokens = [
    " 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\na=extmap-allow-mixed\r\na=msid-semantic: WMS\r\nm=application ",
    "a=mid:0\r\na=sctp-port:5000\r\na=max-message-size:262144\r\n",
    "a=ice-options:trickle\r\na=fingerprint:sha-256 ",
    "v=0\r\no=- ", " IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n", "a=group:BUNDLE ",
    "a=extmap-allow-mixed\r\n", "a=msid-semantic: WMS\r\n", "m=application ",
    " UDP/DTLS/SCTP webrtc-datachannel\r\n", "c=IN IP4 0.0.0.0\r\n",
    "a=ice-options:trickle\r\n", "a=ice-ufrag:", "a=ice-pwd:", "a=fingerprint:sha-256 ",
    "a=setup:actpass\r\n", "a=setup:active\r\n", "a=setup:passive\r\n", "a=mid:",
    "a=sctp-port:5000\r\n", "a=max-message-size:262144\r\n", "candidate:", " 1 udp ",
    " 1 UDP ",
    "a=candidate:", " 1 tcp ", " 1 TCP ", " 9 typ host tcptype active generation 0 network-id ",
    " typ host generation 0 network-id ", " network-cost 10\r\n", "a=end-of-candidates\r\n",
    " typ host", " generation 0", " network-id ", " network-cost ", " ufrag ",
    "c=IN IP4 ", "192.168.", ".local", "\r\n"
];
const unsupported = "Unsupported connection details. Update Rool on both devices and retry.";
const payloadSize = 127, maxParts = 16;
const fp = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}/;
function encode(text) {
    const out = [];
    const addresses = [];
    if (text.length > 16384 || /[^\r\n -~]/.test(text))
        throw new Error(unsupported);
    for (let i = 0; i < text.length;) {
        const match = text[i + 2] === ":" && fp.exec(text.slice(i));
        if (match) {
            out.push(255, ...match[0].split(":").map(x => parseInt(x, 16)));
            i += match[0].length;
            continue;
        }
        // SDP repeats an interface address in the connection and candidate lines.
        const ip = text[i - 1] === " " && /^(?:\d{1,3}\.){3}\d{1,3}(?= |\r|\n)/.exec(text.slice(i, i + 16));
        if (ip) {
            const octets = ip[0].split(".").map(Number);
            if (octets.every(n => n <= 255) && octets.join(".") === ip[0]) {
                const previous = addresses.indexOf(ip[0]);
                if (previous >= 0)
                    out.push(250, previous);
                else {
                    out.push(249, ...octets);
                    if (addresses.length < 256)
                        addresses.push(ip[0]);
                }
                i += ip[0].length;
                continue;
            }
        }
        // Pack decimal IDs, priorities and ports without losing precision.
        // Leave leading zeroes and values outside uint64 as literal text.
        const digits = /[1-9]/.test(text[i]) && /^[1-9]\d{3,19}(?!\d)/.exec(text.slice(i, i + 21));
        if (digits) {
            let value = BigInt(digits[0]);
            if (value <= 0xffffffffffffffffn) {
                const packed = [];
                while (value) {
                    packed.push(Number(value & 255n));
                    value >>= 8n;
                }
                out.push(240 + packed.length, ...packed);
                i += digits[0].length;
                continue;
            }
        }
        const index = tokens.findIndex(t => text.startsWith(t, i));
        if (index < 0)
            out.push(text.charCodeAt(i++));
        else {
            out.push(128 + index);
            i += tokens[index].length;
        }
    }
    return Uint8Array.from(out);
}
function decode(data) {
    let text = "";
    const addresses = [];
    for (let i = 0; i < data.length; i++) {
        const b = data[i];
        if (b === 255) {
            if (i + 32 >= data.length)
                throw new Error(unsupported);
            text += Array.from(data.subarray(i + 1, i + 33), v => v.toString(16).padStart(2, "0")).join(":").toUpperCase();
            i += 32;
        }
        else if (b === 249) {
            if (i + 4 >= data.length)
                throw new Error(unsupported);
            const address = data.subarray(i + 1, i + 5).join(".");
            if (addresses.length < 256)
                addresses.push(address);
            text += address;
            i += 4;
        }
        else if (b === 250) {
            const address = addresses[data[++i]];
            if (!address)
                throw new Error(unsupported);
            text += address;
        }
        else if (b >= 241 && b <= 248) {
            const length = b - 240;
            if (i + length >= data.length)
                throw new Error(unsupported);
            let value = 0n;
            for (let j = length; j > 0; j--)
                value = (value << 8n) | BigInt(data[i + j]);
            text += value.toString();
            i += length;
        }
        else if (b >= 128 && tokens[b - 128])
            text += tokens[b - 128];
        else if (b === 10 || b === 13 || (b >= 32 && b <= 126))
            text += String.fromCharCode(b);
        else
            throw new Error(unsupported);
        if (text.length > 16384)
            throw new Error(unsupported);
    }
    return text;
}
// Validate the whole data-only envelope. Never split, rewrite or reinsert
// ICE lines. Only the browser interprets the embedded host candidates.
function validate(sdp) {
    const lines = sdp.split(/\r?\n/);
    const media = lines.filter(line => line.startsWith("m="));
    if (lines[0] !== "v=0" || media.length !== 1 ||
        !/^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel$/i.test(media[0]) ||
        !lines.some(line => line.startsWith("a=fingerprint:")) ||
        !lines.some(line => line.startsWith("a=ice-ufrag:")) ||
        !lines.some(line => line.startsWith("a=ice-pwd:")) ||
        lines.some(line => line.includes("\r") || (/^a=candidate:/i.test(line) &&
            !/^a=candidate:\S+ 1 (udp|tcp) \d+ \S+ \d+ typ host( |$)/i.test(line))))
        throw new Error(unsupported);
    if (!/^a=candidate:/m.test(sdp))
        throw new Error("No local address found. Check your Wi-Fi connection and local network access.");
}
export function describe(desc, session, audible) {
    if ((desc.type !== "offer" && desc.type !== "answer") || !desc.sdp)
        throw new Error(unsupported);
    validate(desc.sdp);
    const body = encode(desc.sdp);
    const count = Math.ceil(body.length / payloadSize);
    if (count > maxParts)
        throw new Error("Too many network details for sound. Disconnect unused networks and retry.");
    const flags = Number(desc.type === "answer") | Number(audible) << 1;
    return Array.from({ length: count }, (_, index) => {
        const chunk = body.subarray(index * payloadSize, (index + 1) * payloadSize);
        const frame = new Uint8Array(13 + chunk.length);
        frame.set([82, 53, flags, index, count]);
        const view = new DataView(frame.buffer);
        view.setUint32(5, session);
        frame.set(chunk, 9);
        view.setUint32(frame.length - 4, checksum(frame.subarray(0, -4)));
        return frame;
    });
}
export function reader(type, session, progress) {
    const parts = new Map();
    let count = 0, mode = -1;
    return (frame) => {
        if (frame.length < 14 || frame.length > 140 || frame[0] !== 82 || frame[1] !== 53)
            return;
        const view = new DataView(frame.buffer, frame.byteOffset, frame.length);
        const id = view.getUint32(5), flags = frame[2], index = frame[3], total = frame[4];
        if (flags > 3 || Boolean(flags & 1) !== (type === "answer") || index >= total || total > maxParts ||
            (index + 1 < total && frame.length !== 140) || (session !== undefined && id !== session) ||
            (count && (count !== total || mode !== flags)) || parts.has(index) ||
            view.getUint32(frame.length - 4) !== checksum(frame.subarray(0, -4)))
            return;
        session = id;
        count = total;
        mode = flags;
        parts.set(index, frame.slice(9, -4));
        progress?.(parts.size, count);
        if (parts.size !== count)
            return;
        const body = new Uint8Array((total - 1) * payloadSize + parts.get(total - 1).length);
        for (const [i, part] of parts)
            body.set(part, i * payloadSize);
        const sdp = decode(body);
        validate(sdp);
        return { description: { type, sdp }, session: id, audible: Boolean(flags & 2) };
    };
}
// Read-only diagnostics for the exact descriptions exchanged over audio.
// Only fixed labels and counts leave this function.
export function routeCounts(sdp) {
    const counts = { IPv4: 0, IPv6: 0, mDNS: 0, TCP: 0 };
    for (const line of sdp.split(/\r?\n/)) {
        if (!line.startsWith("a=candidate:"))
            continue;
        const [, , protocol, , address] = line.split(/\s+/);
        if (!address)
            continue;
        if (protocol.toLowerCase() === "tcp")
            counts.TCP++;
        else if (address.toLowerCase().endsWith(".local"))
            counts.mDNS++;
        else if (address.includes(":"))
            counts.IPv6++;
        else
            counts.IPv4++;
    }
    return Object.entries(counts).filter(([, n]) => n).map(([key, n]) => n + " " + key).join(", ") || "none";
}
