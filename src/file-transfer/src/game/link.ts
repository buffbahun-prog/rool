import { SenderWS } from "../../ws/sender-ws";
import { RecieverWS } from "../../ws/reciever-ws";
import { createPeerConnection } from "../core/webrtc";

const label = "rool-rally-v1";

// Each phone has its own room and independent peer connection. Only the SDP
// and ICE candidates use the room. Inputs and game state go over WebRTC.
export class PadLink {
    private pc = createPeerConnection();
    private channel?: RTCDataChannel;
    private socket?: SenderWS | RecieverWS;
    private timer?: ReturnType<typeof setTimeout>;
    private stopped = false;
    private candidates: RTCIceCandidateInit[] = [];
    private claimed = false;

    constructor(private opened: () => void, private message: (text: string) => void,
        private failed: () => void) {
        this.pc.onconnectionstatechange = () => {
            if (this.pc.connectionState === "failed") this.fail();
        };
    }

    private fail = () => {
        if (this.stopped) return;
        this.close();
        this.failed();
    };

    cancelJoin() {
        this.socket?.cancelInvite();
        this.close();
    }

    close() {
        this.stopped = true;
        clearTimeout(this.timer);
        this.socket?.close();
        this.pc.close();
    }

    send(text: string) {
        const c = this.channel;
        if (c?.readyState !== "open" || c.bufferedAmount > 2048) return;
        try { c.send(text); } catch { this.fail(); }
    }

    private bind(c: RTCDataChannel) {
        if (this.channel || c.label !== label) { c.close(); return this.fail(); }
        this.channel = c;
        c.onmessage = e => {
            if (!this.stopped && typeof e.data === "string" && e.data.length < 256) this.message(e.data);
        };
        c.onerror = c.onclose = this.fail;
        const ready = () => {
            if (this.stopped) return;
            clearTimeout(this.timer);
            this.socket?.close();
            this.pc.onicecandidate = null;
            this.opened();
        };
        if (c.readyState === "open") ready();
        else c.onopen = ready;
    }

    private add = ({value}: {value: string | string[]}) => {
        for (const raw of Array.isArray(value) ? value : [value]) {
            try {
                const ice = JSON.parse(raw);
                if (this.pc.remoteDescription) void this.pc.addIceCandidate(ice).catch(() => {});
                else this.candidates.push(ice);
            } catch { /* Ignore malformed candidates. */ }
        }
    };

    private async accept(raw: string) {
        if (this.claimed || this.stopped) return;
        this.claimed = true;
        await this.pc.setRemoteDescription(JSON.parse(raw));
        for (const c of this.candidates) await this.pc.addIceCandidate(c).catch(() => {});
        this.candidates = [];
        if (this.socket instanceof RecieverWS) {
            await this.pc.setLocalDescription(await this.pc.createAnswer());
            this.socket.sendAnswer(JSON.stringify(this.pc.localDescription));
        }
    }

    async host(codeReady: (code: string) => void) {
        const ws = this.socket = new SenderWS();
        let code = "";
        ws.on("roomCreate", p => { code = p.code; });
        ws.on("error", this.fail);
        ws.on("cancelled", this.fail);
        ws.on("answer", p => {
            if (!this.claimed) this.timer = setTimeout(this.fail, 30000);
            void this.accept(p.value).catch(this.fail);
        });
        ws.on("recieverCandidates", this.add);
        this.timer = setTimeout(this.fail, 20000);
        await ws.init();
        if (this.stopped) return ws.close();
        this.bind(this.pc.createDataChannel(label, {ordered: false, maxRetransmits: 0}));
        this.pc.onicecandidate = e => { if (e.candidate) ws.sendSenderCandidates(JSON.stringify(e.candidate)); };
        await this.pc.setLocalDescription(await this.pc.createOffer());
        if (this.stopped) return;
        ws.sendOffer(JSON.stringify(this.pc.localDescription));
        clearTimeout(this.timer);
        if (!this.stopped) codeReady(code);
    }

    async join(code: string) {
        const ws = this.socket = new RecieverWS();
        ws.on("error", this.fail);
        ws.on("cancelled", this.fail);
        ws.on("offer", p => void this.accept(p.value).catch(this.fail));
        ws.on("senderCandidates", this.add);
        this.pc.ondatachannel = e => this.bind(e.channel);
        this.pc.onicecandidate = e => { if (e.candidate) ws.sendRecieverCandidates(JSON.stringify(e.candidate)); };
        this.timer = setTimeout(this.fail, 30000);
        await ws.init(code);
        if (this.stopped) ws.close();
    }
}
