// Keep diagnostics on this device. Never serialize an SDP, stats object,
// error message, candidate string or microphone input into the report.
function endpoint(address?: string, port?: number) {
    const ip = address?.endsWith(".local") ? "mDNS" :
        address && /^(?:\d{1,3}\.){3}\d{1,3}$/.test(address) ? address :
        address?.includes(":") && /^[a-f\d:.]+$/i.test(address) ? "["+address+"]" : "?";
    return ip+":"+(Number.isInteger(port) ? port : "?");
}

function candidate(c?: Partial<RTCIceCandidate> & {ip?: string; networkType?: string; candidateType?: string}) {
    if (!c) return "?";
    const network = /^(wifi|ethernet|vpn|cellular|unknown)$/.test(c.networkType ?? "") ? c.networkType : "";
    return [c.candidateType ?? c.type, c.protocol, c.tcpType, endpoint(c.address ?? c.ip ?? undefined,c.port ?? undefined),network]
        .filter(Boolean).join(" ");
}

const counters = ["requestsSent","requestsReceived","responsesSent","responsesReceived","bytesSent","bytesReceived"] as const;
type Pair = { label:string; route:string; state:string; peaks:number[]; last:number; present:boolean };

export class SoundReport {
    private start = performance.now();
    private events = new AbortController();
    private lines: string[] = [];
    private pairs = new Map<string,Pair>();
    private timer?: ReturnType<typeof setInterval>;
    private samples = 0;
    private skipped = 0;
    private pcState = "";
    private transport = "";
    private failures = 0;

    constructor(build:string, readonly sender:boolean) {
        const ua = globalThis.navigator?.userAgent ?? "";
        const browser = ua.match(/(?:Edg|Firefox|CriOS|Chrome|Version)\/\d+/)?.[0] ?? "unknown";
        const os = ua.match(/Android|iPhone|iPad|Windows|Macintosh|Linux/)?.[0] ?? "unknown";
        this.line(`Rool sound | build ${build} | ${sender ? "sender" : "receiver"} | ${new Date().toISOString()}`);
        this.line(`${os} ${browser} online=${globalThis.navigator?.onLine} secure=${globalThis.isSecureContext} ICE servers=0`);
    }

    // Only call with app-controlled labels and explicitly selected fields.
    line(event:string) {
        if (this.events.signal.aborted) return;
        if (this.lines.length >= 400) {
            this.lines.splice(120,1);
            this.skipped++;
        }
        this.lines.push("+"+((performance.now()-this.start)/1000).toFixed(3)+"s "+event);
    }

    error(stage:string, error:unknown) {
        const name = error instanceof Error || error instanceof DOMException ? error.name : "";
        this.line(stage+" "+(/^(NotAllowed|NotFound|InvalidState|Operation|InvalidAccess|NotReadable|Abort|Security|NotSupported|Type|Syntax|RTC|Overconstrained)Error$/.test(name) ? name : "error"));
    }

    description(direction:"send"|"receive", desc:RTCSessionDescriptionInit, session:number) {
        const sdp = desc.sdp ?? "";
        const routes = sdp.split(/\r?\n/).filter(l=>/^a=candidate:/i.test(l));
        this.line(`${direction} ${desc.type} attempt=${session.toString(16)} chars=${sdp.length} candidates=${routes.length} endOfCandidates=${sdp.includes("a=end-of-candidates")}`);
        for (const route of routes.slice(0,32)) {
            const fields = route.split(/\s+/);
            const protocol = /^(udp|tcp)$/i.test(fields[2]) ? fields[2].toLowerCase() : "?";
            const tcp = route.match(/ tcptype (active|passive|so)\b/i)?.[1] ?? "";
            this.line(`  ${protocol} ${endpoint(fields[4],Number(fields[5]))} ${tcp}`);
        }
    }

    watch(pc:RTCPeerConnection) {
        const signal = this.events.signal;
        const state = () => {
            const value = `signaling=${pc.signalingState} gathering=${pc.iceGatheringState} ICE=${pc.iceConnectionState} WebRTC=${pc.connectionState} DTLS=${pc.sctp?.transport?.state ?? "-"} SCTP=${pc.sctp?.state ?? "-"}`;
            if (value !== this.pcState) this.line(this.pcState=value);
        };
        let busy = false;
        const poll = async () => {
            if (busy || signal.aborted) return;
            busy = true;
            try {
                state();
                const stats = await pc.getStats();
                if (!signal.aborted) this.sample(stats);
            } catch (error) {
                if (!signal.aborted && ++this.failures===1) this.error("getStats",error);
            } finally { busy = false; }
        };
        for (const event of ["signalingstatechange","icegatheringstatechange","iceconnectionstatechange","connectionstatechange"]) {
            pc.addEventListener(event,()=>{ state(); void poll(); },{signal});
        }
        pc.addEventListener("icecandidate",e=>this.line(e.candidate ? "gathered "+candidate(e.candidate) : "gathering ended"),{signal});
        pc.addEventListener("icecandidateerror",e=>this.line("ICE candidate error "+(e as RTCPeerConnectionIceErrorEvent).errorCode),{signal});
        pc.addEventListener("datachannel",()=>this.line("Remote data channel received"),{signal});
        if (typeof window !== "undefined") {
            for (const event of ["online","offline"]) window.addEventListener(event,()=>this.line(event),{signal});
        }
        this.timer = setInterval(poll,500);
        void poll();
    }

    private sample(stats:RTCStatsReport) {
        this.samples++;
        const now = performance.now();
        const seen = new Set<string>();
        let selected:string|undefined;
        stats.forEach(s=>{
            if (s.type==="transport") selected = s.selectedCandidatePairId;
        });
        const transport:string[] = [];
        stats.forEach(s=>{
            if (s.type==="transport") transport.push(`transport ICE=${s.iceState ?? "?"} role=${s.iceRole ?? "?"} DTLS=${s.dtlsState ?? "?"}`);
            if (s.type==="data-channel") transport.push("channel="+s.state);
            if (s.type!=="candidate-pair") return;
            seen.add(s.id);
            let pair = this.pairs.get(s.id);
            if (!pair) {
                pair = {label:"P"+(this.pairs.size+1),route:"",state:"",peaks:[],last:0,present:false};
                this.pairs.set(s.id,pair);
            }
            const route = candidate(stats.get(s.localCandidateId))+" -> "+candidate(stats.get(s.remoteCandidateId));
            const state = s.state+" nominated="+s.nominated+" selected="+(selected===s.id);
            const changed = !pair.present || route!==pair.route || state!==pair.state;
            if (changed) this.line(pair.label+" "+route+" "+state);
            pair.present = true;
            pair.route = route;
            pair.state = state;
            counters.forEach((key,i)=>{
                if (Number.isFinite(s[key])) pair.peaks[i] = Math.max(pair.peaks[i] ?? 0,s[key]);
            });
            if (changed || now-pair.last>=2000) {
                pair.last = now;
                this.line(pair.label+" "+counters.map(k=>s[k] ?? "?").join("/")+" RTT(s)="+(s.currentRoundTripTime ?? "?"));
            }
        });
        for (const [id,pair] of this.pairs) {
            if (pair.present && !seen.has(id)) {
                this.line(pair.label+" removed from stats");
                pair.present = false;
            }
        }
        const value = transport.join(" ");
        if (value!==this.transport) { this.transport = value; this.line(value || "transport unavailable"); }
    }

    stop(reason:string) {
        if (this.events.signal.aborted) return;
        this.line(reason);
        this.events.abort();
        clearInterval(this.timer);
    }

    text() {
        const lines = this.lines.slice();
        if (this.skipped) lines.splice(120,0,`... ${this.skipped} events omitted ...`);
        lines.splice(2,0,"Counters: "+counters.join("/")+" (? = unavailable)");
        lines.push(`Stats samples=${this.samples} errors=${this.failures} pairsSeen=${this.pairs.size}`);
        for (const pair of this.pairs.values()) {
            lines.push(`${pair.label} peak ${counters.map((_,i)=>pair.peaks[i] ?? "?").join("/")} ${pair.route} ${pair.state} present=${pair.present}`);
        }
        return lines.join("\n");
    }
}
