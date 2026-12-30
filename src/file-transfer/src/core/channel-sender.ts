const HIGH_WATER = 8 * 1024 * 1024;
const LOW_WATER = HIGH_WATER / 2;
const MAX_ATTEMPTS = 20;

// Each file has its own worker, but all workers share one SCTP send buffer.
export class ChannelSender {
    private drain?: Promise<void>;
    private readonly stopped = new AbortController();

    constructor(private readonly channel: RTCDataChannel, private readonly observeQueue?: (bytes: number) => void) {
        channel.bufferedAmountLowThreshold = LOW_WATER;
        const stop = () => this.stop();
        channel.addEventListener("closing", stop);
        channel.addEventListener("close", stop);
        channel.addEventListener("error", stop);
    }

    stop() {
        this.stopped.abort(new Error("Transfer channel disconnected"));
    }

    private checkOpen() {
        this.stopped.signal.throwIfAborted();
        if (this.channel.readyState !== "open") throw new Error("Transfer channel is not open");
    }

    private waitForDrain() {
        if (!this.drain) {
            const { channel, stopped: { signal } } = this;
            this.drain = new Promise<void>((resolve, reject) => {
                const cleanup = () => {
                    signal.removeEventListener("abort", onAbort);
                    channel.removeEventListener("bufferedamountlow", onLow);
                    this.drain = undefined;
                };
                const onAbort = () => {
                    cleanup();
                    reject(signal.reason);
                };
                const onLow = () => {
                    cleanup();
                    resolve();
                };
                signal.addEventListener("abort", onAbort);
                channel.addEventListener("bufferedamountlow", onLow);
            });
        }
        return this.drain;
    }

    async send(data: Uint8Array, pause?: () => void, resume?: () => void) {
        this.checkOpen();
        const congested = this.channel.bufferedAmount > HIGH_WATER;
        if (congested) pause?.();
        // Other waiting workers may refill the buffer before this one runs.
        while (this.channel.bufferedAmount > HIGH_WATER) {
            await this.waitForDrain();
            this.checkOpen();
        }
        this.channel.send(data as Uint8Array<ArrayBuffer>);
        this.observeQueue?.(this.channel.bufferedAmount);
        if (congested) resume?.();
    }

    private retryDelay(ms: number) {
        const { signal } = this.stopped;
        return new Promise<void>((resolve, reject) => {
            signal.throwIfAborted();
            const timer = setTimeout(() => {
                signal.removeEventListener("abort", onAbort);
                resolve();
            }, ms);
            const onAbort = () => {
                clearTimeout(timer);
                reject(signal.reason);
            };
            signal.addEventListener("abort", onAbort);
        });
    }

    async sendUntilAck(data: Uint8Array, acknowledged: () => boolean) {
        if (!data.byteLength) throw new Error("Data payload empty");
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            if (acknowledged()) return;
            await this.send(data);
            if (acknowledged()) return;
            try {
                await this.retryDelay(500 * attempt);
            } catch (error) {
                if (acknowledged()) return;
                throw error;
            }
        }
        if (!acknowledged()) throw new Error("Ack timeout");
    }
}
