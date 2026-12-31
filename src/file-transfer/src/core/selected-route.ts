type Endpoint = {
    address?: string;
    ip?: string;
    port?: number;
    candidateType?: string;
    protocol?: string;
    networkType?: string;
};

function endpoint(candidate?: Endpoint) {
    const address = candidate?.address || candidate?.ip || "";
    const ip = address.endsWith(".local") ? "mDNS (IP hidden)" :
        /^(?:\d{1,3}\.){3}\d{1,3}$/.test(address) ? address :
        address.includes(":") && /^[a-f0-9:.]+$/i.test(address) ? "["+address+"]" : "IP unavailable";
    const port = candidate?.port;
    const kind = candidate?.candidateType ?? "";
    return (["host","srflx","prflx","relay"].includes(kind) ? kind : "unknown") +
        " · " + ip + (port && Number.isInteger(port) ? ":"+port : "");
}

// Nominated or successful pairs may be unused. Only show a selection
// explicitly identified by the browser, never the first working pair.
export function selectedRoute(stats: RTCStatsReport) {
    let id: string | undefined;
    let legacy: string | undefined;
    stats.forEach(s => {
        if (s.type === "transport" && s.selectedCandidatePairId) id = s.selectedCandidatePairId;
        if (s.type === "candidate-pair" && s.selected === true) legacy = s.id;
    });
    const key = id ?? legacy;
    const pair = key && stats.get(key);
    if (!pair || pair.type !== "candidate-pair") return;
    const local: Endpoint | undefined = stats.get(pair.localCandidateId);
    const remote: Endpoint | undefined = stats.get(pair.remoteCandidateId);
    const protocol = local?.protocol || remote?.protocol || "";
    const network = local?.networkType ?? "";
    const route = [
        "This device · "+endpoint(local),
        "Other device · "+endpoint(remote),
        "Protocol · "+(/^(udp|tcp)$/i.test(protocol) ? protocol.toUpperCase() : "unavailable"),
        "Local interface · "+(["wifi","ethernet","cellular","vpn","wimax","bluetooth"].includes(network) ? network : "unavailable")
    ].join("\n");
    const seconds = pair.currentRoundTripTime;
    const latency = Number.isFinite(seconds) && seconds >= 0 ? (seconds*1000).toFixed(1)+" ms" : "unavailable";
    return {route, latency};
}
