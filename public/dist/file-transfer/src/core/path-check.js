// Retain counts only. A successful addIceCandidate means the browser parsed
// an address, not that it reached the other device.
export function networkChecks() {
    let sent = 0, replies = 0, incoming = 0, pairs = 0;
    let reached = false, sampled = false, dtls = "new";
    return {
        sample(stats) {
            sampled = true;
            let tx = 0, rx = 0, requests = 0, count = 0;
            stats.forEach(stat => {
                if (stat.type === "transport") {
                    dtls = stat.dtlsState ?? dtls;
                    if (stat.selectedCandidatePairId)
                        reached = true;
                }
                if (stat.type !== "candidate-pair")
                    return;
                count++;
                tx += stat.requestsSent ?? 0;
                rx += stat.responsesReceived ?? 0;
                requests += stat.requestsReceived ?? 0;
                if (stat.state === "succeeded")
                    reached = true;
            });
            // Failed pairs may disappear from later reports.
            sent = Math.max(sent, tx);
            replies = Math.max(replies, rx);
            incoming = Math.max(incoming, requests);
            pairs = Math.max(pairs, count);
        },
        noPairs: () => sampled && !pairs,
        summary() {
            if (!sampled)
                return "Waiting for network statistics…";
            return `Pairs ${pairs} · Checks sent ${sent} · Replies ${replies} · Incoming ${incoming} · DTLS ${dtls}`;
        },
        failure() {
            if (reached || dtls === "failed" || dtls === "connected")
                return "The devices reached each other, but the secure connection didn’t finish. Reopen Rool on both devices and retry.";
            if (sent && !replies && !incoming)
                return "No network checks came back. Check local network permissions on both devices and try another Wi-Fi network or a phone hotspot.";
            if (sampled && !pairs)
                return "No usable network path was found. Check local network permissions and make sure both devices are on the same private Wi-Fi.";
            return "The network connection didn’t finish. Try another Wi-Fi network or a phone hotspot.";
        }
    };
}
export function monitorPath(pc, display) {
    const checks = networkChecks();
    let stopped = false;
    async function poll() {
        try {
            const stats = await pc.getStats();
            if (stopped)
                return;
            checks.sample(stats);
            display(checks.summary());
        }
        catch { /* Diagnostics must not interrupt pairing. */ }
        if (!stopped)
            timer = window.setTimeout(poll, 750);
    }
    let timer = window.setTimeout(poll, 0);
    return {
        failure: checks.failure,
        summary: checks.summary,
        noPairs: checks.noPairs,
        stop() {
            stopped = true;
            clearTimeout(timer);
        }
    };
}
