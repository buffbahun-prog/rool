import { classic, framing, surfacePath, transform, transition } from "./camera.js";
import { contactInfo } from "./interior.js";
import { clamp } from "./engine.js";
import { capArc, depth, screenPoint } from "./projection.js";
import { colors } from "./court.js";
import { add, cap, compass, covers, cross, dot, scale, unit } from "./orbit.js";
const tau = 2 * Math.PI;
const gold = "#ffe892";
function circle(c, x, y, r, ink, fill = false) {
    c.beginPath();
    c.arc(x, y, r, 0, tau);
    if (fill) {
        c.fillStyle = ink;
        c.fill();
    }
    else {
        c.strokeStyle = ink;
        c.stroke();
    }
}
function ring(n, angle, project, c) {
    const u = unit(cross(n, Math.abs(n[1]) > .9 ? [1, 0, 0] : [0, 1, 0]));
    const v = cross(n, u);
    const center = scale(n, Math.cos(angle)), r = Math.sin(angle);
    c.beginPath();
    for (let j = 0; j <= 64; j++) {
        const t = tau * j / 64;
        const p = add(add(center, u, r * Math.cos(t)), v, r * Math.sin(t));
        c.lineTo(...project(p));
    }
    c.closePath();
}
// The same equidistant map is used on the phone and beside the court.
export function radar(c, x, y, r, color, paddle, target, caught) {
    c.save();
    c.translate(x, y);
    c.scale(r / 100, r / 100);
    circle(c, 0, 0, 100, "#101624", true);
    c.lineWidth = 1.4;
    for (const size of [25, 50, 75, 100])
        circle(c, 0, 0, size, size === 100 ? color : "#435069");
    c.strokeStyle = "#526078";
    c.beginPath();
    c.moveTo(-100, 0);
    c.lineTo(100, 0);
    c.moveTo(0, -100);
    c.lineTo(0, 100);
    c.stroke();
    const project = n => {
        const [a, b] = compass(n);
        return [a * 100, b * 100];
    };
    ring(paddle, cap, project, c);
    c.fillStyle = color + "70";
    c.fill();
    c.strokeStyle = color;
    c.lineWidth = 3;
    c.stroke();
    circle(c, ...project(paddle), 3, color, true);
    if (target) {
        const [a, b] = target;
        const ink = caught ? "#78ffbd" : gold;
        circle(c, a * 100, b * 100, 9, "#090b10", true);
        circle(c, a * 100, b * 100, 8, ink);
        circle(c, a * 100, b * 100, 3, ink, true);
    }
    c.restore();
}
const radius = 422;
const project = v => {
    const [x, y] = screenPoint(v);
    return [750 + radius * x, 450 + radius * y];
};
function surface(c, normal, ink, front) {
    for (const fraction of [1, .78, .5, .24]) {
        const arc = capArc(normal, cap * fraction, front);
        if (!arc)
            continue;
        c.save();
        c.translate(750, 450);
        c.rotate(arc.rotation);
        c.beginPath();
        for (let j = 0; j <= 96; j++) {
            const [x, y] = arc.point(arc.start + (arc.end - arc.start) * j / 96);
            c.lineTo(x * radius, y * radius);
        }
        if (fraction === 1) {
            // Fill the actual spherical patch up to the limb, even edge-on.
            if (arc.horizon) {
                // Keep the curved silhouette in the fill and outer border only.
                const end = front ? arc.horizon : -arc.horizon;
                c.arc(0, 0, radius, end, -end, front);
            }
            c.closePath();
            const light = c.createRadialGradient(0, 0, 0, 0, 0, radius);
            light.addColorStop(0, ink + (front ? "90" : "50"));
            light.addColorStop(.8, ink + (front ? "af" : "63"));
            light.addColorStop(1, ink + (front ? "eb" : "82"));
            c.fillStyle = light;
            c.fill();
            c.strokeStyle = front ? "#fff4e9" : ink;
            c.lineWidth = front ? 4 : 3;
            if (!front)
                c.setLineDash([10, 7]);
            c.shadowColor = ink;
            c.shadowBlur = front ? 14 : 0;
        }
        else {
            c.strokeStyle = front ? "#ffffff70" : ink + "90";
            c.lineWidth = 1.6;
        }
        c.stroke();
        c.restore();
    }
}
function marker(c, n, color, size) {
    const [x, y] = project(n);
    c.save();
    c.lineWidth = 3;
    circle(c, x, y, size, "#080c18", true);
    if (depth(n) < 0)
        c.setLineDash([5, 4]);
    circle(c, x, y, size, color);
    circle(c, x, y, size * .4, color, true);
    c.restore();
}
function background(layer, front, rotate) {
    const c = layer.getContext("2d");
    c.clearRect(0, 0, 1500, 900);
    c.lineWidth = 1;
    if (!front) {
        c.fillStyle = "#080a13";
        c.fillRect(0, 0, 1500, 900);
        for (let i = 0; i < 240; i++) {
            c.fillStyle = i % 4 ? "#909cc64d" : "#ffffff70";
            c.fillRect((i * 409) % 1500, (i * i * 29) % 900, 2, 2);
        }
        const glow = c.createRadialGradient(750, 450, 80, 750, 450, 490);
        glow.addColorStop(0, "#12182b");
        glow.addColorStop(.84, "#19253e");
        glow.addColorStop(radius / 490, "#455b83");
        glow.addColorStop(1, "#080a1300");
        c.fillStyle = glow;
        c.fillRect(260, 0, 980, 900);
    }
    function curve(point, ink, bold = false) {
        c.beginPath();
        let skip = true;
        for (let i = 0; i <= 160; i++) {
            const v = rotate(point(i / 160));
            if ((depth(v) >= 0) !== front) {
                skip = true;
                continue;
            }
            if (skip)
                c.moveTo(...project(v));
            else
                c.lineTo(...project(v));
            skip = false;
        }
        c.strokeStyle = ink + (bold ? front ? "cc" : "54" : front ? "52" : "16");
        c.lineWidth = bold ? 3 : 1.5;
        c.stroke();
    }
    for (const side of [-1, 1]) {
        const color = colors[side < 0 ? 0 : 1];
        for (let i = 1; i < 6; i++) {
            const a = side * i * tau / 24;
            curve(t => [Math.sin(t * tau) * Math.cos(a), Math.sin(a), Math.cos(t * tau) * Math.cos(a)], color);
        }
        for (let i = 0; i < 20; i++) {
            const a = i * tau / 20;
            curve(t => [Math.sin(a) * Math.cos(t * tau / 4), side * Math.sin(t * tau / 4), Math.cos(a) * Math.cos(t * tau / 4)], color);
        }
    }
    curve(t => [Math.sin(t * tau), 0, Math.cos(t * tau)], "#f5efff", true);
    if (front)
        circle(c, 750, 450, radius, "#9caac7");
}
// The surface guide and flight line have separate visual languages.
// The former bends around the shell. The latter runs through the volume.
function guide(c, path, now) {
    c.save();
    c.lineCap = "round";
    for (const front of [false, true]) {
        c.beginPath();
        for (let i = 1; i < path.length; i++) {
            if ((depth(path[i]) >= 0) !== front)
                continue;
            c.moveTo(...project(path[i - 1]));
            c.lineTo(...project(path[i]));
        }
        c.lineWidth = 7;
        c.strokeStyle = "#050b19ba";
        c.stroke();
        c.lineWidth = 3;
        c.strokeStyle = front ? gold : "#eebb68";
        c.stroke();
    }
    for (let j = 0; j < 3; j++) {
        const i = Math.floor(((now / 1050 + j / 3) % 1) * (path.length - 1));
        circle(c, ...project(path[i]), 4.5, "#fff8c2", true);
    }
    c.restore();
}
function target(c, n, color, seconds) {
    const [x, y] = project(n);
    c.save();
    c.translate(x, y);
    if (seconds !== null) {
        const size = 24 + 47 * Math.min(1, seconds / 1.15);
        c.lineWidth = 5;
        circle(c, 0, 0, size, "#08102299");
        c.lineWidth = 2;
        circle(c, 0, 0, size, color);
    }
    circle(c, 0, 0, 18, "#040916", true);
    c.strokeStyle = color;
    c.lineWidth = 4;
    for (let i = 0; i < 4; i++) {
        c.rotate(tau / 4);
        c.beginPath();
        c.arc(0, 0, 15, .2, 1.37);
        c.stroke();
    }
    circle(c, 0, 0, 5, color, true);
    c.restore();
}
export function globe(canvas, game, poster = false, menu) {
    const c = canvas.getContext("2d");
    const sky = document.createElement("canvas"), grid = document.createElement("canvas");
    sky.width = grid.width = 1500;
    sky.height = grid.height = 900;
    const trail = [];
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let angle = classic, from = classic, to = classic, started = 0;
    let rotate = transform(angle);
    let lastAim = null;
    let duration = 0;
    let dirty = true;
    let contacts = 0;
    let lastContact = null;
    let pulse;
    function move(next, ms) {
        from = angle;
        started = performance.now();
        to = next;
        duration = reduced.matches ? 0 : ms;
    }
    if (menu) {
        menu.onchange = () => {
            if (menu.value === "classic")
                move(classic, 350);
            if (menu.value === "high")
                move({ yaw: 0, pitch: .92 }, 420);
            if (menu.value === "low")
                move({ yaw: 0, pitch: -.92 }, 420);
            if (menu.value === "manual")
                move(angle, 0);
            if (menu.value === "auto")
                lastAim = null;
        };
        let drag;
        canvas.onpointerdown = e => {
            if (!e.isPrimary || e.button !== 0)
                return;
            canvas.setPointerCapture(e.pointerId);
            drag = { x: e.clientX, y: e.clientY, start: angle };
        };
        canvas.onpointermove = e => {
            if (!drag || !canvas.hasPointerCapture(e.pointerId))
                return;
            const x = e.clientX - drag.x, y = e.clientY - drag.y;
            if (Math.hypot(x, y) < 3 && menu.value !== "manual")
                return;
            menu.value = "manual";
            const factor = 3 / Math.max(1, canvas.clientHeight);
            move({ yaw: clamp(drag.start.yaw - x * factor, -1.32, 1.32),
                pitch: clamp(drag.start.pitch + y * factor, -1.25, 1.25) }, 0);
        };
        canvas.onlostpointercapture = () => { drag = undefined; };
    }
    function updateCamera(now, next) {
        if (game.target !== lastAim && menu?.value === "auto" && game.missed === null) {
            const unchanged = game.target && lastAim && dot(game.target, lastAim) > 1 - 1e-8;
            lastAim = game.target;
            if (lastAim && !unchanged) {
                const ms = next?.direct ? Math.min(460, next.seconds * 420) : 460;
                move(framing(lastAim, game.paddles[game.defending], angle), ms);
            }
        }
        const t = duration ? (now - started) / duration : 1;
        const a = t >= 1 ? to : transition(from, to, t);
        if (!dirty && a.yaw === angle.yaw && a.pitch === angle.pitch)
            return;
        dirty = false;
        angle = a;
        rotate = transform(angle);
        background(sky, false, rotate);
        background(grid, true, rotate);
    }
    function plates(front) {
        for (let i = 0; i < game.players; i++) {
            const n = rotate(game.paddles[i]);
            c.save();
            if (!poster && game.target && i !== game.defending)
                c.globalAlpha = .55;
            surface(c, n, colors[i], front);
            c.restore();
        }
    }
    return (moving) => {
        const now = performance.now();
        const next = contactInfo(game);
        updateCamera(now, next);
        if (game.contacts === contacts + 1 && lastContact) {
            pulse = { at: lastContact.at, time: now, color: game.missed !== null ? "#ff6545" : lastContact.direct ? "#78ffbd" : "#cadcff" };
        }
        if (game.contacts < contacts)
            pulse = undefined;
        contacts = game.contacts;
        lastContact = next;
        c.drawImage(sky, 0, 0);
        const live = game.missed === null;
        const aim = game.target;
        const caught = !!aim && covers(game.paddles[game.defending], aim);
        plates(false);
        if (next && live) {
            c.setLineDash([7, 11]);
            c.lineWidth = 2.5;
            c.strokeStyle = "#eff6ffbf";
            c.beginPath();
            c.moveTo(...project(rotate(game.position)));
            c.lineTo(...project(rotate(next.at)));
            c.stroke();
            c.setLineDash([]);
        }
        if (!moving)
            trail.length = 0;
        trail.forEach((v, i) => {
            c.globalAlpha = (i + 1) / 24;
            circle(c, ...project(rotate(v)), 4 + i * .8, gold, true);
        });
        c.globalAlpha = 1;
        if (moving)
            trail.push(game.position);
        if (trail.length > 13)
            trail.shift();
        c.drawImage(grid, 0, 0);
        plates(true);
        if (!poster && aim && !caught) {
            const path = surfacePath(game.paddles[game.defending], aim).map(rotate);
            guide(c, path, reduced.matches ? 0 : now);
        }
        for (let i = 0; i < game.players; i++) {
            const n = rotate(game.paddles[i]);
            marker(c, n, colors[i], 11);
        }
        if (next && !next.direct && live)
            target(c, rotate(next.at), "#bddeff", next.seconds);
        if (aim)
            target(c, rotate(aim), caught ? "#78ffbd" : gold, next?.direct ? next.seconds : null);
        if (pulse && now - pulse.time < 420) {
            const t = (now - pulse.time) / 420;
            c.save();
            c.globalAlpha = 1 - t;
            c.lineWidth = 5;
            circle(c, ...project(rotate(pulse.at)), 22 + 70 * t, pulse.color);
            c.restore();
        }
        const ball = rotate(game.position);
        const [x, y] = project(ball);
        c.shadowColor = "#ffce57";
        c.shadowBlur = 28;
        circle(c, x, y, 17 + depth(ball) * 5, gold, true);
        c.shadowBlur = 0;
        circle(c, x - 4, y - 4, 7, "#fffcec", true);
        if (poster)
            return;
        for (let i = 0; i < 2; i++) {
            const cx = i ? 1336 : 164, color = colors[i];
            const n = game.paddles[i];
            const goal = game.defending === i ? aim : null;
            c.textAlign = "center";
            c.font = "bold 27px monospace";
            c.fillStyle = color;
            c.fillText(i ? game.players === 1 ? "AUTO WALL" : "P2 / TOP" : "P1 / BOTTOM", cx, 258);
            if (i >= game.players) {
                c.fillStyle = "#bbcadb";
                c.fillText("Auto return", cx, 455);
                continue;
            }
            radar(c, cx, 450, 120, color, n, goal ? compass(goal) : null, caught);
            c.fillStyle = "#c6d1e8";
            c.font = "22px system-ui";
            c.fillText("Paddle · " + side(rotate(n)), cx, 298);
            c.font = "bold 26px monospace";
            c.fillStyle = goal ? caught ? "#78ffbd" : gold : "#afb7ce";
            if (goal && live && !caught) {
                // Use the fixed phone coordinates, never the moving camera axes.
                const [px, py] = compass(n), [tx, ty] = compass(goal);
                c.fillText("MOVE", cx - 23, 629);
                c.save();
                c.translate(cx + 44, 619);
                c.rotate(Math.atan2(ty - py, tx - px));
                c.beginPath();
                c.moveTo(-15, 0);
                c.lineTo(14, 0);
                c.moveTo(3, -11);
                c.lineTo(14, 0);
                c.lineTo(3, 11);
                c.lineWidth = 4;
                c.strokeStyle = gold;
                c.stroke();
                c.restore();
            }
            else {
                c.fillText(goal ? live ? "ON TARGET" : "MISS" : "STANDBY", cx, 629);
            }
            if (goal && live) {
                c.font = "22px system-ui";
                c.fillText("Target · " + side(rotate(goal)), cx, 665);
            }
        }
    };
}
function side(n) {
    const d = depth(n);
    return Math.abs(d) < .09 ? "Rim" : d > 0 ? "Front" : "Back";
}
