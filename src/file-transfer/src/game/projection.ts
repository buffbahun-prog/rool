import { clamp } from "./engine";
import { Point, Vec } from "./orbit";

// Orthographic camera tilted above the equator. Screen y points down.
const sin = .32, cos = Math.sqrt(1-sin*sin);
export const depth = ([,y,z]: Vec) => sin*y + cos*z;
export const screenPoint = ([x,y,z]: Vec): Point => [x, sin*z - cos*y];

// In screen coordinates rotated toward the paddle center, the center normal
// is (radial, 0, d). The small circle n·p = cos(angle) changes visible
// sides where its depth reaches zero. Close each part along the globe's
// silhouette, not a chord through the sphere.
export function capArc(n: Vec, angle: number, front: boolean) {
    const [x,y] = screenPoint(n);
    const radial = Math.hypot(x,y), d = depth(n);
    const s = Math.sin(angle), c = Math.cos(angle);
    if (front ? d <= -s : d >= s) return null;
    const split = Math.abs(d) < s;
    const cut = split ? Math.acos(clamp(-d*c/(radial*s),-1,1)) : Math.PI;
    return {
        rotation: Math.atan2(y,x),
        start: split && !front ? cut : -cut,
        end: split && !front ? 2*Math.PI-cut : cut,
        horizon: split ? Math.acos(clamp(c/radial,-1,1)) : 0,
        point(t: number): Point {
            return [radial*c - d*s*Math.cos(t), s*Math.sin(t)];
        }
    };
}
