export const width = 1000, height = 600, half = 98, inset = 36, radius = 12;
export const step = 1 / 120;
export const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(x, low));

export function tilt(degrees: number) {
    if (!Number.isFinite(degrees)) return 0;
    return Math.sign(degrees) * clamp((Math.abs(degrees) - 2) / 26, 0, 1);
}

export function roll(beta: number, gamma: number, orientation: number) {
    // Project gravity onto the screen's horizontal axis in portrait or landscape.
    const rad = Math.PI / 180;
    const x = Math.sin(gamma * rad) * Math.cos(beta * rad);
    const y = Math.sin(beta * rad);
    return Math.asin(clamp(x * Math.cos(orientation * rad) + y * Math.sin(orientation * rad), -1, 1)) / rad;
}

export class Rally {
    x = width / 2;
    y = height / 2;
    vx = 0;
    vy = 0;
    hits = 0;
    missed: number | null = null;
    paddles = [width / 2, width / 2];
    private velocity = [0, 0];

    constructor(readonly players: 1 | 2) {}

    serve(direction: number, towardsTop = false) {
        this.x = width / 2;
        this.y = height / 2;
        this.vx = direction < 0 ? -165 : 165;
        this.vy = towardsTop && this.players === 2 ? -340 : 340;
        this.hits = 0;
        this.missed = null;
    }

    tick(axes: number[], moving: boolean) {
        for (let i = 0; i < this.players; i++) {
            const previous = this.paddles[i];
            const target = width / 2 + clamp(axes[i] || 0, -1, 1) * (width / 2 - half);
            const delta = clamp((target - previous) * 0.2, -1600 * step, 1600 * step);
            this.paddles[i] += delta;
            this.velocity[i] = delta / step;
        }
        if (!moving || this.missed !== null) return;
        this.x += this.vx * step;
        this.y += this.vy * step;
        if (this.x < radius || this.x > width - radius) {
            const wall = this.x < radius ? radius : width - radius;
            this.x = 2 * wall - this.x;
            this.vx *= -1;
        }
        if (this.players === 1 && this.vy < 0) {
            if (this.y <= radius) {
                this.y = 2 * radius - this.y;
                this.vy *= -1;
            }
            return;
        }
        const i = this.vy > 0 ? 0 : 1;
        const side = i === 0 ? 1 : -1;
        const line = i === 0 ? height - inset - radius : inset + radius;
        if ((this.y - line) * side < 0) return;
        // At the corners the ball can still graze the paddle after its leading
        // edge crosses the face. Only declare a miss once its center passes.
        const dx = this.x - this.paddles[i];
        const excess = Math.max(0, Math.abs(dx) - half);
        const depth = (this.y - line) * side;
        const contact = radius - Math.sqrt(Math.max(0, radius ** 2 - excess ** 2));
        if (excess > radius || depth < contact) {
            if (depth >= radius) {
                this.missed = i;
                return {player: i, cue: "loss" as const};
            }
            return;
        }
        const offset = clamp(dx / half, -1, 1);
        this.y = 2 * (line + side * contact) - this.y;
        this.hits++;
        const speed = Math.min(950, Math.hypot(this.vx, this.vy) + 23);
        const angle = clamp(offset * 0.98 + this.velocity[i] * 0.00022 + this.vx / speed * 0.18, -1.1, 1.1);
        this.vx = speed * Math.sin(angle);
        this.vy = -side * speed * Math.cos(angle);
        return {player: i, cue: "hit" as const};
    }
}
