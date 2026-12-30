export const MiB = 1024 * 1024;
export const chunk = 128 * 1024;
export const sizes = [8, 32, 64];
export function sample(size) {
    if (!sizes.includes(size))
        throw new Error("Unsupported test size");
    const block = new Uint8Array(chunk);
    for (let i = 0; i < chunk; i += 65536)
        crypto.getRandomValues(block.subarray(i, i + 65536));
    return new File(Array(size * MiB / chunk).fill(block), "speed-test.bin");
}
