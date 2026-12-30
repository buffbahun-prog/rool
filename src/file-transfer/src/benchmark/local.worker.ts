import { SHA256 } from "../utils/hasher";
import { generateTemporaryTransferKey, encryptData, decryptData } from "../crypto/encrypt-decrypt";
import { MiB, chunk, sample } from "./sample";

async function run(size: number, handle: FileSystemFileHandle) {
    const file = sample(size);
    const block = new Uint8Array(await file.slice(0, chunk).arrayBuffer());
    const key = await generateTemporaryTransferKey();
    const encrypted = await encryptData(block, key);

    async function measure(label: string, task: () => Promise<void>) {
        self.postMessage({label});
        const start = performance.now();
        await task();
        self.postMessage({label, ms: performance.now() - start});
    }
    await measure("Generated file read", async () => {
        for (let i = 0; i < file.size; i += 8 * MiB) {
            await file.slice(i, i + 8 * MiB).arrayBuffer();
        }
    });
    await measure("SHA-256", async () => {
        const hash = new SHA256();
        for (let i = 0; i < file.size; i += chunk) hash.update(block);
        hash.digest();
    });
    await measure("AES-GCM encryption", async () => {
        for (let i = 0; i < file.size; i += chunk) await encryptData(block, key);
    });
    await measure("AES-GCM decryption", async () => {
        for (let i = 0; i < file.size; i += chunk) await decryptData(encrypted.ciphertext, encrypted.iv, key);
    });
    await measure("Browser storage write", async () => {
        const stream = await handle.createWritable();
        try {
            for (let i = 0; i < file.size; i += chunk) await stream.write(block);
            await stream.close();
        } catch (error) {
            await stream.abort().catch(() => {});
            throw error;
        }
    });
    const stored = await handle.getFile();
    if (stored.size !== file.size) throw new Error("Incomplete storage write");
    await measure("Browser storage read", async () => {
        for (let i = 0; i < stored.size; i += 8 * MiB) {
            await stored.slice(i, i + 8 * MiB).arrayBuffer();
        }
    });
}
self.onmessage = ({data}: MessageEvent<{size: number, handle: FileSystemFileHandle}>) => {
    run(data.size, data.handle).then(() => self.postMessage({done: true}))
        .catch(error => self.postMessage({error: String(error)}));
};
