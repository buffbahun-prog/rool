import { bytes, checksum } from "./codec.js";
// One data channel, one ICE component, SHA-256 DTLS, UDP host candidates.
// Send the variable fields only. Never pass arbitrary audio bytes through as SDP.
const capacity = 140; // ggwave variable-length payload
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\.local$/i;
const hex = (b) => b.toString(16).padStart(2, "0");
const octets = (s) => s.match(/[a-f\d]{2}/gi).map(x => parseInt(x, 16));
const credential = /^[a-zA-Z0-9+/]+$/;
const token = /^[\w.-]{1,16}$/;
const bad = "This browser’s connection format isn’t supported by sound pairing.";
function ipv4(address) {
    const parts = address.split(".");
    if (parts.length !== 4 || parts.some(p => !/^\d{1,3}$/.test(p) || +p > 255 || String(+p) !== p))
        return [];
    return parts.map(Number);
}
export function privateIPv4(address) {
    const [a, b] = ipv4(address);
    return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
function local(address) {
    if (/^[a-z\d][a-z\d-]{0,62}\.local$/i.test(address))
        return true;
    if (/^(f[cd][\da-f]{2}|fe[89ab][\da-f]):[\da-f:]+$/i.test(address)) {
        try {
            return !!new URL("http://[" + address + "]/");
        }
        catch {
            return false;
        }
    }
    const [a, b] = ipv4(address);
    return privateIPv4(address) ||
        (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}
function candidate(line) {
    const [, component, transport, priority, address, port, typ, kind] = line.split(/\s+/);
    if (component !== "1" || transport?.toLowerCase() !== "udp" || typ !== "typ" ||
        kind !== "host" || !local(address) || !Number.isInteger(+port) || +port < 1 || +port > 65535)
        return [];
    const data = uuid.test(address) ? octets(address.slice(0, -6).replaceAll("-", "")) : Array.from(bytes(address));
    // Do not let a link-local IPv6 or carrier interface crowd out Wi-Fi.
    const rank = privateIPv4(address) ? 0 : address.endsWith(".local") ? 1 : 2;
    return [{ rank, priority: Number(priority), data: [+port >> 8, +port & 255, uuid.test(address) ? 0 : data.length, ...data] }];
}
export function describe(desc, session, audible, extra = []) {
    const lines = desc.sdp?.split(/\r?\n/) ?? [];
    const field = (name) => lines.find(l => l.startsWith("a=" + name + ":"))?.slice(name.length + 3) ?? "";
    const fingerprint = field("fingerprint");
    const answer = desc.type === "answer";
    const setup = field("setup");
    const port = Number(field("sctp-port"));
    const max = Number(field("max-message-size") || 65536);
    const fields = [field("mid"), field("ice-ufrag"), field("ice-pwd")];
    if (!/^sha-256 (?:[a-f\d]{2}:){31}[a-f\d]{2}$/i.test(fingerprint) ||
        !lines.some(l => /^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel$/i.test(l)) ||
        !Number.isInteger(port) || port < 1 || port > 65535 || !Number.isInteger(max) || max < 0 || max > 0xffffffff ||
        (answer ? !["active", "passive"].includes(setup) : setup !== "actpass") ||
        !token.test(fields[0]) || !fields.slice(1).every(x => credential.test(x)))
        throw new Error(bad);
    const frame = new Uint8Array(capacity);
    const view = new DataView(frame.buffer);
    frame.set([82, 50, Number(answer) | Number(audible) << 1 | Number(setup === "passive") << 2]);
    view.setUint32(3, session);
    view.setUint16(7, port);
    view.setUint32(9, max);
    frame.set(octets(fingerprint.slice(8)), 13);
    let offset = 45;
    for (const value of fields) {
        if (offset + 1 + value.length > capacity - 4)
            throw new Error(bad);
        frame[offset++] = value.length;
        frame.set(bytes(value), offset);
        offset += value.length;
    }
    const candidates = [...lines.filter(l => l.startsWith("a=candidate:")), ...extra]
        .flatMap(candidate).sort((a, b) => a.rank - b.rank || b.priority - a.priority);
    const seen = new Set();
    for (const { data } of candidates) {
        if (seen.has(data.join()) || offset + data.length > capacity - 4)
            continue;
        frame.set(data, offset);
        offset += data.length;
        seen.add(data.join());
    }
    if (!seen.size)
        throw new Error("No usable local address. Join the same private Wi-Fi and allow local network access, then retry.");
    view.setUint32(offset, checksum(frame.subarray(0, offset)));
    return frame.slice(0, offset + 4);
}
export function readDescription(frame, expecting, session) {
    const end = frame.length - 4;
    if (frame.length > capacity || end < 48 || frame[0] !== 82 || frame[1] !== 50)
        return;
    const view = new DataView(frame.buffer, frame.byteOffset, frame.length);
    const flags = frame[2], id = view.getUint32(3), port = view.getUint16(7);
    const answer = expecting === "answer";
    if (!port || flags > 7 || Boolean(flags & 1) !== answer || (!answer && flags & 4) ||
        (session !== undefined && session !== id) || view.getUint32(end) !== checksum(frame.subarray(0, end)))
        return;
    const fingerprint = Array.from(frame.subarray(13, 45), hex).join(":").toUpperCase();
    let offset = 45;
    const string = () => {
        const length = frame[offset++];
        const start = offset;
        offset += length;
        return String.fromCharCode(...frame.subarray(start, offset));
    };
    const mid = string(), ufrag = string(), password = string();
    if (!token.test(mid) || !credential.test(ufrag) || !credential.test(password))
        return;
    const candidates = [];
    while (offset < end) {
        if (offset + 3 > end)
            return;
        const udp = view.getUint16(offset);
        offset += 2;
        let address;
        if (!frame[offset]) {
            offset++;
            const raw = Array.from(frame.subarray(offset, offset + 16), hex).join("");
            offset += 16;
            address = [raw.slice(0, 8), raw.slice(8, 12), raw.slice(12, 16), raw.slice(16, 20), raw.slice(20)].join("-") + ".local";
        }
        else
            address = string();
        if (!udp || !local(address) || offset > end)
            return;
        const i = candidates.length;
        candidates.push({
            candidate: `candidate:${i + 1} 1 udp ${2122260223 - i * 256} ${address} ${udp} typ host`,
            sdpMid: mid, sdpMLineIndex: 0, usernameFragment: ufrag
        });
    }
    if (!candidates.length)
        return;
    const setup = answer ? (flags & 4 ? "passive" : "active") : "actpass";
    const sdp = [
        "v=0", `o=- ${id} 2 IN IP4 127.0.0.1`, "s=-", "t=0 0", "a=group:BUNDLE " + mid,
        "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0",
        "a=ice-ufrag:" + ufrag, "a=ice-pwd:" + password, "a=fingerprint:sha-256 " + fingerprint,
        "a=setup:" + setup, "a=mid:" + mid, "a=sctp-port:" + port, "a=max-message-size:" + view.getUint32(9),
        "a=ice-options:trickle", ""
    ].join("\r\n");
    return { description: { type: expecting, sdp }, candidates, session: id, audible: Boolean(flags & 2) };
}
// The optional address is entered on this device, never transmitted by sound.
// Keep all original routes and only use ports advertised by the paired peer.
export function routesFor(candidates, address = "") {
    if (!address)
        return candidates;
    if (!privateIPv4(address))
        throw new Error("Enter the other device’s private Wi-Fi IPv4 address.");
    const routes = [...candidates];
    const seen = new Set();
    for (const route of candidates) {
        const parts = route.candidate.split(" ");
        if (parts[4] === address)
            seen.add(parts[5]);
    }
    for (const route of candidates) {
        const parts = route.candidate.split(" ");
        if (seen.has(parts[5]) || parts[4].includes(":"))
            continue;
        seen.add(parts[5]);
        parts[0] = "candidate:" + (routes.length + 1);
        parts[4] = address;
        routes.push({ ...route, candidate: parts.join(" ") });
    }
    return routes;
}
export async function connectRoutes(pc, routes) {
    if (!pc.localDescription || !pc.remoteDescription || pc.signalingState !== "stable")
        throw new Error("The connection details are incomplete. Restart pairing on both devices.");
    const results = await Promise.allSettled(routes.map(route => pc.addIceCandidate(route)));
    const accepted = results.filter(result => result.status === "fulfilled").length;
    if (!accepted)
        throw new Error("The browser rejected all Wi-Fi addresses. Update Rool on both devices and try again.");
    return accepted;
}
