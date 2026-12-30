import { createPeerConnection } from "./webrtc";
import { createSignature, verifySignature } from "../crypto/encrypt-decrypt";

// The room only relays these messages. Bind each replacement SDP to the
// original peer's key and to this attempt, never to the short room code alone.
type Description = { id: string; description: RTCSessionDescriptionInit };
const encode = (body: string) => new TextEncoder().encode("rool/recovery/v1\n" + body);

export class Recovery {
    private socket?: WebSocket;
    private pc?: RTCPeerConnection;
    private timer?: ReturnType<typeof setTimeout>;
    private interval?: ReturnType<typeof setInterval>;
    private outgoing?: string;
    private attempt?: string;
    private failures = 0;
    private generation = 0;

    constructor(
        private readonly room: string,
        private readonly initiator: boolean,
        private readonly signingKey: CryptoKey,
        private readonly peerKey: CryptoKey,
        private readonly connected: (pc: RTCPeerConnection, channel: RTCDataChannel) => void,
    ) {}

    stop() {
        this.generation++;
        clearTimeout(this.timer);
        clearInterval(this.interval);
        this.socket?.close();
        this.socket = undefined;
        this.pc?.close();
        this.pc = undefined;
        this.outgoing = undefined;
        this.attempt = undefined;
    }

    start() {
        this.stop();
        const generation = this.generation;
        const retry = () => {
            if (generation !== this.generation) return;
            this.stop();
            const delay = Math.min(8000, 500 * 2 ** this.failures++);
            this.timer = setTimeout(() => this.start(), delay);
        };
        const endpoint = new URL("/room/" + this.room + "?resume=1", location.origin);
        endpoint.protocol = location.protocol === "https:" ? "wss:" : "ws:";
        const socket = this.socket = new WebSocket(endpoint);
        this.timer = setTimeout(retry, 25000);
        socket.onclose = socket.onerror = retry;
        socket.onopen = () => {
            if (generation !== this.generation) return;
            // The other tab may not have rejoined yet. Repeat the same signed
            // description, without creating additional offers or replaying ICE.
            this.interval = setInterval(() => this.publish(), 1500);
            if (this.initiator) this.negotiate(crypto.randomUUID()).catch(retry);
        };
        let processing = Promise.resolve();
        socket.onmessage = event => {
            processing = processing.then(async () => {
                if (generation !== this.generation || typeof event.data !== "string") return;
                let message: Description;
                try {
                    const {body, signature} = JSON.parse(event.data);
                    if (typeof body !== "string" || !Array.isArray(signature) || signature.length !== 64) return;
                    if (!await verifySignature(encode(body), Uint8Array.from(signature), this.peerKey)) return;
                    message = JSON.parse(body);
                } catch { return; }
                if (generation !== this.generation) return;
                const {id, description} = message;
                if (this.initiator) {
                    if (id === this.attempt && description.type === "answer" && this.pc?.signalingState === "have-local-offer") {
                        await this.pc.setRemoteDescription(description);
                    }
                } else if (description.type === "offer" && id !== this.attempt) {
                    await this.negotiate(id, description);
                }
            }).catch(retry);
        };
    }

    private publish() {
        if (this.outgoing && this.socket?.readyState === WebSocket.OPEN) this.socket.send(this.outgoing);
    }

    private async negotiate(id: string, offer?: RTCSessionDescriptionInit) {
        this.attempt = id;
        this.outgoing = undefined;
        this.pc?.close();
        const pc = this.pc = createPeerConnection();
        const accept = (channel: RTCDataChannel) => {
            const open = () => {
                if (pc !== this.pc) return;
                this.failures = 0;
                this.pc = undefined; // ownership passes to PeerTransfer
                this.stop();
                this.connected(pc, channel);
            };
            if (channel.readyState === "open") open();
            else channel.onopen = open;
        };
        if (offer) {
            pc.ondatachannel = event => accept(event.channel);
            await pc.setRemoteDescription(offer);
        } else {
            accept(pc.createDataChannel("fileTransfer"));
        }
        await pc.setLocalDescription(offer ? await pc.createAnswer() : await pc.createOffer());
        if (pc.iceGatheringState !== "complete") {
            await new Promise<void>(resolve => {
                const finish = () => {
                    clearTimeout(deadline);
                    pc.onicegatheringstatechange = null;
                    resolve();
                };
                const deadline = setTimeout(finish, 4000);
                pc.onicegatheringstatechange = () => {
                    if (pc.iceGatheringState === "complete") finish();
                };
            });
        }
        if (pc !== this.pc) return;
        const body = JSON.stringify({id, description: pc.localDescription});
        const signature = await createSignature(encode(body), this.signingKey);
        if (pc !== this.pc) return;
        this.outgoing = JSON.stringify({body, signature: Array.from(signature)});
        this.publish();
    }
}
