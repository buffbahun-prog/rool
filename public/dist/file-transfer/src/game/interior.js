import { colors } from "./court.js";
import { ring } from "./globe.js";
import { add, ballRadius, cap, compass, covers, scale, unit } from "./orbit.js";
const tau = 2 * Math.PI;
const gold = "#ffe588", green = "#65ffbf", ice = "#cadcff";
// Two back-to-back 180° lenses at the center. Mirror the upper view so
// moving the phone right always moves right on the shared display.
export function lens(v) {
    return Math.hypot(...v) === 0 ? [0, 0] : compass(unit(v));
}
export function contactInfo(game) {
    if (!game.next)
        return null;
    const at = game.next;
    const direct = at === game.target;
    const player = Math.abs(at[1]) < 1e-10 ? game.defending : at[1] > 0 ? 1 : 0;
    const distance = Math.hypot(...add(scale(at, 1 - ballRadius), game.position, -1));
    return { at, player, direct, seconds: distance / Math.hypot(...game.velocity) };
}
// Split the flight at the equator, so the exit and entry marks occupy
// exactly the same direction on the two lenses.
export function flight(p, hit, player) {
    const end = scale(hit, 1 - ballRadius);
    const origin = p[1] > 0 ? 1 : 0;
    if (origin === player || p[1] === 0)
        return [{ side: player, start: p, end }];
    const seam = add(p, add(end, p, -1), p[1] / (p[1] - end[1]));
    return [{ side: origin, start: p, end: seam }, { side: player, start: seam, end }];
}
function disc(c, x, y, r, ink, filled = false) {
    c.beginPath();
    c.arc(x, y, r, 0, tau);
    if (filled) {
        c.fillStyle = ink;
        c.fill();
    }
    else {
        c.strokeStyle = ink;
        c.stroke();
    }
}
function wall(c, r, ink) {
    const bg = c.createRadialGradient(0, 0, 0, 0, 0, r);
    bg.addColorStop(0, "#090e1c");
    bg.addColorStop(.65, "#111c32");
    bg.addColorStop(.96, ink + "37");
    bg.addColorStop(1, ink + "65");
    c.beginPath();
    c.arc(0, 0, r, 0, tau);
    c.fillStyle = bg;
    c.fill();
    c.lineWidth = 1.4;
    // Curves of constant x and z along the concave wall.
    for (let i = -8; i <= 8; i++) {
        const k = i / 9, q = Math.sqrt(1 - k * k);
        c.strokeStyle = i ? ink + "41" : ink + "85";
        for (const row of [true, false]) {
            c.beginPath();
            for (let j = 0; j <= 72; j++) {
                const a = Math.PI * (j / 72 - .5);
                const [x, y] = compass([k, q * Math.cos(a), q * Math.sin(a)]);
                c.lineTo(r * (row ? x : y), r * (row ? y : x));
            }
            c.stroke();
        }
    }
    c.setLineDash([3, 9]);
    for (const f of [.25, .5, .75])
        disc(c, 0, 0, r * f, "#ddeeff32");
    c.setLineDash([]);
    c.lineWidth = 3;
    disc(c, 0, 0, r, ink + "ac");
    for (let i = 0; i < 120; i++) {
        const a = tau * i / 120;
        c.beginPath();
        c.arc(0, 0, r + 8, a, a + .018);
        c.strokeStyle = i % 5 ? ink + "50" : ink;
        c.stroke();
    }
}
function paddle(c, n, r, ink) {
    const project = (v) => {
        const [x, y] = compass(v);
        return [r * x, r * y];
    };
    c.save();
    ring(n, cap, project, c);
    c.fillStyle = ink + "72";
    c.fill();
    c.strokeStyle = ink;
    c.lineWidth = 6;
    c.shadowBlur = 18;
    c.shadowColor = ink;
    c.stroke();
    c.shadowBlur = 0;
    ring(n, cap * .93, project, c);
    c.strokeStyle = "#ffffffaa";
    c.lineWidth = 1.5;
    c.stroke();
    disc(c, ...project(n), 5, "white", true);
    c.restore();
}
function bullseye(c, ink, seconds) {
    c.save();
    c.lineWidth = 3;
    if (seconds !== null) {
        const size = 21 + 56 * Math.min(1, seconds / 1.25);
        disc(c, 0, 0, size, "#050814bc");
        c.lineWidth = 2;
        disc(c, 0, 0, size, ink);
    }
    disc(c, 0, 0, 19, "#040916", true);
    c.strokeStyle = ink;
    c.lineWidth = 4;
    for (let i = 0; i < 4; i++) {
        c.rotate(tau / 4);
        c.beginPath();
        c.arc(0, 0, 15, .2, 1.37);
        c.stroke();
    }
    disc(c, 0, 0, 5, ink, true);
    c.restore();
}
export function interior(canvas, game) {
    const c = canvas.getContext("2d");
    const solo = game.players === 1;
    const panels = solo ? [[517, 450, 361], [1242, 450, 185]] : [[374, 450, 337], [1126, 450, 337]];
    const sky = document.createElement("canvas");
    sky.width = 1500;
    sky.height = 900;
    const b = sky.getContext("2d");
    b.fillStyle = "#080a13";
    b.fillRect(0, 0, 1500, 900);
    panels.forEach(([x, y, r], i) => {
        b.save();
        b.translate(x, y);
        wall(b, r, colors[i]);
        b.restore();
    });
    const trail = [];
    let flash;
    let contacts = 0;
    let previous = null;
    return (moving) => {
        const now = performance.now();
        const next = contactInfo(game);
        if (game.contacts === contacts + 1 && previous) {
            flash = { at: previous.at, player: previous.player, time: now,
                ink: game.missed !== null ? "#ff7258" : previous.direct ? green : ice };
        }
        if (game.contacts < contacts)
            flash = undefined;
        contacts = game.contacts;
        previous = next;
        if (!moving)
            trail.length = 0;
        const missed = game.missed !== null;
        const segments = next && !missed ? flight(game.position, next.at, next.player) : [];
        c.drawImage(sky, 0, 0);
        panels.forEach(([cx, cy, r], i) => {
            const auto = i >= game.players;
            const aim = i === game.defending ? game.target : null;
            const aligned = !!aim && covers(game.paddles[i], aim);
            const incoming = next?.player === i ? next : null;
            const ink = missed ? "#ff8168" : aligned ? green : gold;
            const color = colors[i];
            c.save();
            c.translate(cx, cy);
            c.textAlign = "center";
            c.font = "bold 29px monospace";
            c.fillStyle = color;
            c.fillText(auto ? "AUTO WALL" : "PLAYER " + (i + 1), 0, -r - 38);
            const status = missed ? game.missed === i ? "MISS" : ""
                : aim ? aligned ? "ON TARGET" : "COVER THE DOT"
                    : incoming ? "AUTO BOUNCE" : auto ? "Automatic return" : "STANDBY";
            c.fillStyle = aim ? ink : "#bfcee4";
            c.font = "bold 26px monospace";
            c.fillText(status, 0, r + 55);
            if (!auto)
                paddle(c, game.paddles[i], r, color);
            const segment = segments.find(part => part.side === i);
            if (segment && next) {
                // Sample the 3D segment before projection. A straight line in
                // screen space would give the wrong path near the equator.
                c.beginPath();
                const delta = add(segment.end, segment.start, -1);
                for (let j = 0; j <= 48; j++) {
                    const v = add(segment.start, delta, j / 48);
                    const [x, y] = lens(v);
                    c.lineTo(r * x, r * y);
                }
                c.setLineDash([6, 10]);
                c.lineWidth = 3;
                c.strokeStyle = next.direct ? gold + "bb" : ice + "aa";
                c.stroke();
                c.setLineDash([]);
                if (segments.length === 2) {
                    const [x, y] = lens(segments[0].end);
                    const a = Math.atan2(y, x);
                    c.beginPath();
                    c.arc(0, 0, r, a - .044, a + .044);
                    c.lineWidth = 7;
                    c.strokeStyle = gold;
                    c.stroke();
                }
            }
            const point = (v) => {
                const [x, y] = lens(v);
                return [r * x, r * y];
            };
            if (aim) {
                c.save();
                c.translate(...point(aim));
                bullseye(c, ink, incoming?.direct ? incoming.seconds : null);
                c.restore();
            }
            else if (incoming) {
                c.save();
                c.translate(...point(incoming.at));
                bullseye(c, ice, incoming.seconds);
                c.restore();
            }
            if (flash && flash.player === i && now - flash.time < 450) {
                c.save();
                const t = (now - flash.time) / 450;
                c.globalAlpha = 1 - t;
                c.lineWidth = 5;
                disc(c, ...point(flash.at), 20 + 90 * t, flash.ink);
                c.restore();
            }
            if (next) {
                trail.forEach((v, j) => {
                    if ((v[1] > 0 ? 1 : 0) !== i)
                        return;
                    c.globalAlpha = (j + 1) / 26;
                    disc(c, ...point(v), 3 + j * .7, gold, true);
                });
                c.globalAlpha = 1;
                if ((segments[0]?.side ?? next.player) === i) {
                    const [x, y] = point(game.position);
                    const size = Math.min(32, r * ballRadius / Math.hypot(...game.position));
                    c.shadowColor = "#ffc342";
                    c.shadowBlur = 25;
                    disc(c, x, y, size, gold, true);
                    c.shadowBlur = 0;
                    disc(c, x - size * .24, y - size * .24, size * .43, "#fff", true);
                }
            }
            c.restore();
        });
        if (moving)
            trail.push(game.position);
        if (trail.length > 12)
            trail.shift();
    };
}
