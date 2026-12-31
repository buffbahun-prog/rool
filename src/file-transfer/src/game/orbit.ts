import { clamp, step } from "./engine";

export type Vec = [number, number, number];
export type Point = [number, number];
export const cap = Math.PI / 8;
export const ballRadius = 0.039;
const limit = 1 - ballRadius;
const halfPi = Math.PI / 2;
export const dot = (a: Vec, b: Vec) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
export const add = (a: Vec, b: Vec, k: number): Vec =>
    [a[0]+b[0]*k, a[1]+b[1]*k, a[2]+b[2]*k];
export const scale = (a: Vec, k: number): Vec => [a[0]*k, a[1]*k, a[2]*k];
export const unit = (a: Vec) => scale(a, 1 / Math.hypot(...a));
export const cross = (a: Vec, b: Vec): Vec =>
    [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];

// x is right, y is up, z is toward the players. Both controllers use the
// same overhead compass. Keep the entire circular cap on its owner's side.
export function plate(player: number, x: number, z: number): Vec {
    return direction(player,x,z,halfPi-cap);
}

export function fromCompass([x,z]: Point, player: number): Vec {
    return direction(player,x,z,halfPi);
}

function direction(player: number, x: number, z: number, maxAngle: number): Vec {
    const r = Math.hypot(x, z);
    const angle = Math.min(r * halfPi, maxAngle);
    const s = r ? Math.sin(angle) / r : 0;
    return [x*s, (player === 0 ? -1 : 1)*Math.cos(angle), z*s];
}

export function compass(n: Vec): Point {
    const r = Math.hypot(n[0], n[2]);
    const k = r ? Math.atan2(r, Math.abs(n[1])) / (halfPi*r) : 0;
    return [n[0]*k, n[2]*k];
}

export function covers(center: Vec, contact: Vec) {
    return dot(center, contact) >= Math.cos(cap) - 1e-10;
}

// Reflect across the local tangent plane. Only the normal component flips.
export function reflect(velocity: Vec, normal: Vec) {
    return add(velocity, normal, -2 * dot(velocity, normal));
}

// A flush cap shares the sphere's normal. Add a tangent impulse away from
// the paddle center so players can steer by catching the ball off-center.
function paddleReturn(bounce: Vec, n: Vec, center: Vec, random: () => number) {
    const offset = add(scale(n, dot(center,n)), center, -1);
    let direction = add(unit(bounce), offset, .18 / Math.sin(cap));

    // Sample once at contact, never during flight or target prediction.
    const u = unit(cross(n, Math.abs(n[1]) < .9 ? [0,1,0] : [1,0,0]));
    const phase = random() * 2 * Math.PI;
    const spread = .035 * Math.sqrt(random());
    direction = add(direction, u, spread * Math.cos(phase));
    direction = add(direction, cross(n,u), spread * Math.sin(phase));

    // Keep grazing shots far enough inward for the eight-contact forecast.
    const inward = -dot(direction,n);
    const tangent = add(direction,n,inward);
    return unit(add(tangent,n,-Math.max(inward, .23 * Math.hypot(...tangent))));
}

// Positive ray/sphere root for a ball center inside the arena.
function impactTime(p: Vec, v: Vec) {
    const b = dot(p,v), a = dot(v,v);
    return (Math.sqrt(Math.max(0, b*b + a*(limit*limit - dot(p,p)))) - b) / a;
}

export class Orbit {
    position: Vec = [0,0,0];
    velocity: Vec = [0,0,0];
    paddles = [plate(0,0,0), plate(1,0,0)];
    hits = 0;
    missed: number | null = null;
    defending = 0;
    contacts = 0;
    target: Vec | null = null;
    next: Vec | null = null;

    constructor(readonly players: 1 | 2, private readonly random = Math.random) {}

    serve(seed: number, towardsTop = false) {
        this.defending = towardsTop && this.players === 2 ? 1 : 0;
        this.hits = this.contacts = 0;
        this.missed = null;
        // Starting off-center avoids an endless diameter under mirror reflection.
        const a = seed * 2 * Math.PI;
        const n = plate(this.defending, .35*Math.cos(a), .35*Math.sin(a));
        const tangent = unit(cross(n, [Math.cos(a+.6), 0, Math.sin(a+.6)]));
        const incidence = .48 + (seed + .5)*.32;
        this.velocity = add(scale(n, Math.cos(incidence)), tangent, Math.sin(incidence));
        this.position = add(scale(n, limit), this.velocity, -1.18);
        this.predict();
    }

    private owner(n: Vec) {
        // A seam contact belongs to the current defender.
        return Math.abs(n[1]) < 1e-10 ? this.defending : n[1] < 0 ? 0 : 1;
    }

    private predict() {
        let p = this.position, v = this.velocity;
        this.target = null;
        for (let i = 0; i < 8; i++) {
            const n = unit(add(p, v, impactTime(p,v)));
            if (!i) this.next = n;
            if (this.owner(n) === this.defending) {
                if (this.defending < this.players) this.target = n;
                return;
            }
            p = scale(n, limit);
            v = reflect(v,n);
        }
    }

    tick(axes: number[], moving: boolean) {
        for (let i=0; i<this.players; i++) this.paddles[i] = plate(i, axes[i], axes[i+2]);
        if (!moving || this.missed !== null) return;
        const t = impactTime(this.position, this.velocity);
        if (t > step) {
            this.position = add(this.position, this.velocity, step);
            return;
        }
        const n = unit(add(this.position, this.velocity, t));
        this.position = scale(n, limit);
        this.contacts++;
        const player = this.owner(n);
        const due = player === this.defending;
        const manual = due && player < this.players;
        if (manual && !covers(this.paddles[player], n)) {
            this.missed = player;
            return {player, cue: "loss" as const};
        }
        if (due) this.defending = 1 - player;
        this.velocity = reflect(this.velocity,n);
        if (manual) {
            this.hits++;
            const direction = paddleReturn(this.velocity, n, this.paddles[player], this.random);
            this.velocity = scale(direction, clamp(1 + this.hits*.05, 1, 2.35));
        }
        this.position = add(this.position, this.velocity, step-t);
        this.predict();
        if (manual) return {player, cue: "hit" as const};
    }
}
