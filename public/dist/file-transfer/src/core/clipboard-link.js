import { encryptData, decryptData } from "../crypto/encrypt-decrypt.js";
import { DataType } from "../types.js";
export const clipLimit = 48 * 1024;
const TEXT = 1, RECEIPT = 2, TYPING = 3, IDLE = 4;
const encoder = new TextEncoder();
// One outstanding send per direction. The acknowledgement means the other
// page received the text, not that it wrote to the system clipboard.
export class ClipboardLink {
    constructor(show, typing) {
        this.show = show;
        this.typing = typing;
        this.label = "rool-clipboard-v1";
        this.sequence = 0;
        this.lastReceived = 0;
        this.presence = 0;
        this.lastPresence = 0;
    }
    indicate(active) {
        if (!this.channel)
            return;
        // Best effort only. No text, character counts or receipts.
        void this.write(active ? TYPING : IDLE, ++this.presence).catch(() => { });
    }
    get paired() { return !!this.local; }
    connect(channel, local, remote) {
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
    async write(kind, id, text = "") {
        const channel = this.channel;
        if (!this.local || channel?.readyState !== "open")
            throw new Error("Clipboard disconnected.");
        const body = encoder.encode(text);
        if (body.length > clipLimit)
            throw new Error("Shorten the text to 48 KiB or less.");
        const plain = new Uint8Array(5 + body.length);
        plain[0] = kind;
        new DataView(plain.buffer).setUint32(1, id);
        plain.set(body, 5);
        const { iv, ciphertext } = await encryptData(plain, this.local);
        if (this.channel !== channel)
            throw new Error("Clipboard disconnected.");
        const packet = new Uint8Array(1 + iv.length + ciphertext.length);
        packet[0] = DataType.Clipboard;
        packet.set(iv, 1);
        packet.set(ciphertext, 1 + iv.length);
        channel.send(packet);
    }
    async send(text, queued) {
        if (!text || this.pending)
            throw new Error("Enter text and wait for the previous delivery.");
        // Logical clock keeps replies after the messages they answer, even
        // when the devices disagree about wall time.
        const id = ++this.sequence;
        queued?.(id);
        return new Promise((resolve, reject) => {
            const done = (error) => {
                if (id !== this.pending?.id)
                    return;
                clearTimeout(timer);
                this.pending = undefined;
                if (error)
                    reject(error);
                else
                    resolve();
            };
            const timer = setTimeout(() => done(new Error("Delivery unconfirmed. Check the other screen.")), 15000);
            this.pending = { id, done };
            this.write(TEXT, id, text).catch(done);
        });
    }
    async receive(data) {
        const channel = this.channel;
        if (!channel || !this.remote || data.length < 33 || data.length > clipLimit + 33)
            throw new Error("Invalid clipboard message.");
        const plain = await decryptData(data.subarray(12), data.subarray(0, 12), this.remote);
        if (channel !== this.channel)
            return;
        const id = new DataView(plain.buffer, plain.byteOffset).getUint32(1);
        if ((plain[0] === TYPING || plain[0] === IDLE) && plain.length === 5) {
            if (id > this.lastPresence) {
                this.lastPresence = id;
                this.typing?.(plain[0] === TYPING);
            }
        }
        else if (plain[0] === RECEIPT && plain.length === 5) {
            if (this.pending?.id === id)
                this.pending.done();
        }
        else if (plain[0] === TEXT && plain.length > 5 && id > this.lastReceived) {
            this.lastReceived = id;
            this.sequence = Math.max(this.sequence, id);
            this.show(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(plain.subarray(5)), id);
            await this.write(RECEIPT, id);
        }
    }
}
