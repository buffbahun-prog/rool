import { add, ballRadius, scale } from "./orbit.js";
export function contactInfo(game) {
    if (!game.next)
        return null;
    const at = game.next;
    const direct = at === game.target;
    const player = Math.abs(at[1]) < 1e-10 ? game.defending : at[1] > 0 ? 1 : 0;
    const distance = Math.hypot(...add(scale(at, 1 - ballRadius), game.position, -1));
    return { at, player, direct, seconds: distance / Math.hypot(...game.velocity) };
}
