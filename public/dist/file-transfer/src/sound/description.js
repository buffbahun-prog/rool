import { checksum } from "./codec.js";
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
// Wire version 3. Dictionary substitutions preserve the browser's line order,
// optional attributes, ICE foundation, priority and extensions verbatim.
const tokens = [
    "v=0\r\no=- ", " IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n", "a=group:BUNDLE ",
    "a=extmap-allow-mixed\r\n", "a=msid-semantic: WMS\r\n", "m=application ",
    " UDP/DTLS/SCTP webrtc-datachannel\r\n", "c=IN IP4 0.0.0.0\r\n",
    "a=ice-options:trickle\r\n", "a=ice-ufrag:", "a=ice-pwd:", "a=fingerprint:sha-256 ",
    "a=setup:actpass\r\n", "a=setup:active\r\n", "a=setup:passive\r\n", "a=mid:",
    "a=sctp-port:5000\r\n", "a=max-message-size:262144\r\n", "candidate:", " 1 udp ",
    " 1 UDP ", " typ host", " generation 0", " network-id ", " network-cost ", " ufrag ",
    "192.168.", ".local", "\r\n"
];
const unsupported = "Unsupported connection details. Update Rool on both devices and retry.";
const payloadSize = 127, maxParts = 8;
const fp = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}/;
function encode(text) {
    const out = [];
    if (text.length > 16384 || /[^\r\n -~]/.test(text))
        throw new Error(unsupported);
    for (let i = 0; i < text.length;) {
        const match = text[i + 2] === ":" && fp.exec(text.slice(i));
        if (match) {
            out.push(255, ...match[0].split(":").map(x => parseInt(x, 16)));
            i += match[0].length;
            continue;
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
    for (let i = 0; i < data.length; i++) {
        const b = data[i];
        if (b === 255) {
            if (i + 32 >= data.length)
                throw new Error(unsupported);
            text += Array.from(data.subarray(i + 1, i + 33), v => v.toString(16).padStart(2, "0")).join(":").toUpperCase();
            i += 32;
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
function validRoute(line, standard) {
    const match = /^candidate:[\w+/.-]+ 1 (udp|tcp) (\d{1,10}) (\S+) (\d{1,5}) typ (host|srflx)(?: [\w-]+ [\w+/.:-]+)*$/i.exec(line);
    if (!match || +match[2] > 0xffffffff || !+match[4] || +match[4] > 65535)
        return false;
    const address = match[3];
    if (match[1].toLowerCase() === "tcp" && !/ tcptype (active|passive|so)( |$)/i.test(line))
        return false;
    if (match[5].toLowerCase() === "host" && local(address))
        return true;
    if (!standard)
        return false;
    const [first] = ipv4(address);
    if (first > 0 && first !== 127 && first < 224)
        return true;
    if (!/^[23][\da-f]{3}:[\da-f:]+$/i.test(address))
        return false;
    try {
        return !!new URL("http://[" + address + "]/");
    }
    catch {
        return false;
    }
}
// Chrome may report the same endpoint in SDP and ICE events with different
// optional fields. Keep the highest priority, then the more detailed copy.
function uniqueLocal(lines) {
    const endpoints = new Map();
    for (const line of lines) {
        if (!validRoute(line, false))
            continue;
        const [, component, protocol, priority, address, port] = line.split(" ");
        const tcp = line.match(/ tcptype (\w+)/i)?.[1] ?? "";
        const key = [component, protocol, address, port, tcp].join(" ").toLowerCase();
        const old = endpoints.get(key);
        if (!old || +priority > old.priority || (+priority === old.priority && line.length > old.line.length))
            endpoints.set(key, { line, priority: +priority });
    }
    return Array.from(endpoints.values(), v => v.line);
}
export function routeSummary(lines) {
    const counts = { "IPv4 UDP": 0, "IPv6 UDP": 0, "mDNS UDP": 0, TCP: 0 };
    for (const line of uniqueLocal(lines)) {
        const parts = line.split(" ");
        const address = parts[4];
        if (parts[2].toLowerCase() === "tcp")
            counts.TCP++;
        else if (address.includes(":"))
            counts["IPv6 UDP"]++;
        else if (address.toLowerCase().endsWith(".local"))
            counts["mDNS UDP"]++;
        else
            counts["IPv4 UDP"]++;
    }
    return Object.entries(counts).filter(([, n]) => n).map(([key, n]) => n + " " + key).join(", ") || "none";
}
function parse(text, type, standard) {
    const [header, ...routes] = text.split("\n\n");
    const sdp = header + "\r\n";
    const lines = sdp.split("\r\n");
    const one = (key) => {
        const values = lines.filter(l => l.startsWith(key));
        if (values.length !== 1)
            throw new Error(unsupported);
        return values[0].slice(key.length);
    };
    const mid = one("a=mid:"), ufrag = one("a=ice-ufrag:");
    if (lines[0] !== "v=0" || lines.pop() !== "" ||
        lines.some(l => !/^(?:v=0|o=[ -~]+|s=[ -~]+|t=0 0|c=IN IP[46] [\da-fA-F.:]+|m=application [ -~]+|a=(?:group|msid-semantic|ice-ufrag|ice-pwd|ice-options|fingerprint|setup|mid|sctp-port|max-message-size|tls-id|sctpmap):[ -~]+|a=extmap-allow-mixed)$/.test(l)) ||
        !/^application \d+ UDP\/DTLS\/SCTP webrtc-datachannel$/i.test(one("m=")) ||
        !/^[\w.-]{1,16}$/.test(mid) || !/^[\w+/]+$/.test(ufrag) || !/^[\w+/]+$/.test(one("a=ice-pwd:")) ||
        !/^sha-256 (?:[a-f\d]{2}:){31}[a-f\d]{2}$/i.test(one("a=fingerprint:")) ||
        !(type === "offer" ? ["actpass"] : ["active", "passive"]).includes(one("a=setup:")) ||
        !routes.length || !routes.every(line => validRoute(line, true)))
        throw new Error(unsupported);
    const candidates = (standard ? routes : uniqueLocal(routes)).map(candidate => ({ candidate, sdpMid: mid, sdpMLineIndex: 0, usernameFragment: ufrag }));
    if (!candidates.length)
        throw new Error("No shared local route. Check Wi-Fi or turn off Local network only on both devices.");
    return { description: { type, sdp }, candidates };
}
export function describe(desc, session, audible, extra = [], standard = false) {
    if (desc.type !== "offer" && desc.type !== "answer")
        throw new Error(unsupported);
    const lines = (desc.sdp ?? "").trimEnd().split(/\r?\n/);
    const all = [...lines.filter(l => l.startsWith("a=candidate:")), ...extra].map(l => l.replace(/^a=/, ""));
    const routes = standard ? [...new Set(all.filter(line => validRoute(line, true)))] : uniqueLocal(all);
    if (!routes.length)
        throw new Error("No usable local address. Join the same private Wi-Fi and allow local network access, then retry.");
    // Defer checks until after the reply. Keep the SDP and trickled candidates separate.
    const sdp = lines.filter(l => !/^a=(candidate:|end-of-candidates)/.test(l)).join("\r\n") + "\r\n";
    const text = [sdp.slice(0, -2), ...routes].join("\n\n");
    parse(text, desc.type, standard);
    const body = encode(text);
    const count = Math.ceil(body.length / payloadSize);
    if (count > maxParts)
        throw new Error("Too many network details for sound. Disconnect unused networks and retry.");
    const flags = Number(desc.type === "answer") | Number(audible) << 1;
    return Array.from({ length: count }, (_, index) => {
        const chunk = body.subarray(index * payloadSize, (index + 1) * payloadSize);
        const frame = new Uint8Array(13 + chunk.length);
        frame.set([82, 51, flags, index, count]);
        const view = new DataView(frame.buffer);
        view.setUint32(5, session);
        frame.set(chunk, 9);
        view.setUint32(frame.length - 4, checksum(frame.subarray(0, -4)));
        return frame;
    });
}
export function reader(type, session, progress, standard = false) {
    const parts = new Map();
    let count = 0, mode = -1;
    return (frame) => {
        if (frame.length < 14 || frame.length > 140 || frame[0] !== 82 || frame[1] !== 51)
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
        return { ...parse(decode(body), type, standard), session: id, audible: Boolean(flags & 2) };
    };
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
        if (seen.has(parts[5]) || parts[4].includes(":") || parts[7] !== "host" || parts[2].toLowerCase() !== "udp")
            continue;
        seen.add(parts[5]);
        parts[0] = "candidate:" + (routes.length + 1);
        parts[4] = address;
        routes.push({ ...route, candidate: parts.join(" ") });
    }
    return routes;
}
export async function connectRoutes(peer, routes) {
    const pc = peer.pairingConnection;
    if (!pc.localDescription || !pc.remoteDescription || pc.signalingState !== "stable")
        throw new Error("The connection details are incomplete. Restart pairing on both devices.");
    const before = peer.rejectedCandidates;
    await peer.addRemoteCandidate(routes.map(route => JSON.stringify(route)));
    const accepted = routes.length - (peer.rejectedCandidates - before);
    if (!accepted)
        throw new Error("The browser rejected all Wi-Fi addresses. Update Rool on both devices and try again.");
    return accepted;
}
