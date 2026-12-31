import { clamp } from "./engine";
import { add, cap, dot, scale, unit, Vec } from "./orbit";

// Rotate the scene into the existing orthographic camera's frame. The same
// rigid transform drives the mesh, cap silhouettes, ball and wall markers.
export type Angle = {yaw: number; pitch: number};
export const classic: Angle = {yaw: 0, pitch: Math.asin(.32)};
export function transform({yaw,pitch}: Angle) {
    const a = Math.sin(yaw), b = Math.cos(yaw);
    const t = pitch - classic.pitch, s = Math.sin(t), c = Math.cos(t);
    return ([x,y,z]: Vec): Vec => {
        const forward = x*a + z*b;
        return [x*b-z*a, y*c-forward*s, y*s+forward*c];
    };
}

// Choose once per incoming target. Avoid foreshortening both the target
// and the defending paddle, and penalize changes from the last framing.
export function framing(target: Vec, paddle: Vec, previous: Angle): Angle {
    let best = previous, score = Infinity;
    const chordSquared = 2*(1-dot(target,paddle));
    for (let i=-5; i<=5; i++) for (let j=-6; j<=6; j++) {
        const yaw = i*.11, pitch = j*.11;
        const camera: Vec = [Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)];
        const d = dot(camera,target), p = dot(camera,paddle);
        // Orthographic separation is the 3D chord minus its depth component.
        // Penalize a false overlap, especially across opposite faces.
        const gap = Math.sqrt(Math.max(0,chordSquared-(d-p)**2));
        const overlap = d*p < 0 ? Math.max(0,Math.sin(cap)+.1-gap) : 0;
        const loss = 60*Math.max(0,.56-Math.abs(d))**2
            + 12*Math.max(0,.42-Math.abs(p))**2
            + 32*overlap**2
            + 2*Math.max(0,Math.abs(d)-.91)**2
            + .55*(yaw-previous.yaw)**2 + .4*(pitch-previous.pitch)**2
            + .65*yaw*yaw + .18*pitch*pitch + .16*Math.max(0,-d)
            + .09*Math.max(0,.3-Math.abs(pitch));
        if (loss < score) { best = {yaw,pitch}; score = loss; }
    }
    return best;
}

export function transition(from: Angle, to: Angle, progress: number): Angle {
    const t = clamp(progress,0,1);
    const k = t*t*(3-2*t);
    return {yaw:from.yaw+(to.yaw-from.yaw)*k, pitch:from.pitch+(to.pitch-from.pitch)*k};
}

// Equal-angle samples of the shorter great-circle arc on the shell.
export function surfacePath(a: Vec, b: Vec, steps=48): Vec[] {
    const d = clamp(dot(a,b),-1,1);
    if (d>.999999) return [a,b];
    const tangent = unit(add(b,a,-d));
    const angle = Math.acos(d);
    return Array.from({length:steps+1}, (_,i) => {
        const t = angle*i/steps;
        return add(scale(a,Math.cos(t)),tangent,Math.sin(t));
    });
}
