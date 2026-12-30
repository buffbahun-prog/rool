import { encryptData, decryptData } from "../crypto/encrypt-decrypt";
import { DataType } from "../types";

export const clipLimit = 48 * 1024;
const TEXT = 1, RECEIPT = 2;
const encoder = new TextEncoder();

// One outstanding send per direction. The acknowledgement means the other
// page received the text, not that it wrote to the system clipboard.
export class ClipboardLink {
    readonly label = "rool-clipboard-v1";
    private local?: CryptoKey;
    private remote?: CryptoKey;
    private channel?: RTCDataChannel;
    private sequence = 0;
    private lastReceived = 0;
    private pending?: {id: number; done: (error?: Error) => void};

    constructor(private show: (text: string) => void) {}

    get paired() { return !!this.local; }

    connect(channel: RTCDataChannel, local: CryptoKey, remote: CryptoKey) {
        this.channel = channel;
        this.local = local;
        this.remote = remote;
    }

    suspend() {
        this.channel = undefined;
        this.pending?.done(new Error("Delivery unconfirmed. Reconnect before sending again."));
    }

    end() {
        this.suspend();
        this.local = this.remote = undefined;
    }

    private async write(kind: number, id: number, text = "") {
        const channel = this.channel;
        if (!this.local || channel?.readyState !== "open") throw new Error("Clipboard disconnected.");
        const body = encoder.encode(text);
        if (body.length > clipLimit) throw new Error("Shorten the text to 48 KiB or less.");
        const plain = new Uint8Array(5 + body.length);
        plain[0] = kind;
        new DataView(plain.buffer).setUint32(1, id);
        plain.set(body, 5);
        const {iv, ciphertext} = await encryptData(plain, this.local);
        if (this.channel !== channel) throw new Error("Clipboard disconnected.");
        const packet = new Uint8Array(1 + iv.length + ciphertext.length);
        packet[0] = DataType.Clipboard;
        packet.set(iv, 1);
        packet.set(ciphertext, 1 + iv.length);
        channel.send(packet);
    }

    async send(text: string) {
        if (!text || this.pending) throw new Error("Enter text and wait for the previous delivery.");
        const id = ++this.sequence;
        return new Promise<void>((resolve, reject) => {
            const done = (error?: Error) => {
                if (id !== this.pending?.id) return;
                clearTimeout(timer);
                this.pending = undefined;
                if (error) reject(error);
                else resolve();
            };
            const timer = setTimeout(() => done(new Error("Delivery unconfirmed. Check the other screen.")), 15000);
            this.pending = {id, done};
            this.write(TEXT, id, text).catch(done);
        });
    }

    async receive(data: Uint8Array) {
        const channel = this.channel;
        if (!channel || !this.remote || data.length < 33 || data.length > clipLimit + 33)
            throw new Error("Invalid clipboard message.");
        const plain = await decryptData(data.subarray(12), data.subarray(0, 12), this.remote);
        if (channel !== this.channel) return;
        const id = new DataView(plain.buffer, plain.byteOffset).getUint32(1);
        if (plain[0] === RECEIPT && plain.length === 5) {
            if (this.pending?.id === id) this.pending.done();
        } else if (plain[0] === TEXT && plain.length > 5 && id > this.lastReceived) {
            this.lastReceived = id;
            this.show(new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(plain.subarray(5)));
            await this.write(RECEIPT, id);
        }
    }
}
