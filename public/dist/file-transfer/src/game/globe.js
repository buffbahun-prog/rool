import { capArc, depth, screenPoint } from "./projection.js";
import { colors } from "./court.js";
import { add, cap, compass, covers, cross, scale, unit } from "./orbit.js";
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
export function ring(n, angle, project, c) {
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
function background(front) {
    const layer = document.createElement("canvas");
    layer.width = 1500;
    layer.height = 900;
    const c = layer.getContext("2d");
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
            const v = point(i / 160);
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
    return layer;
}
export function globe(canvas, game, poster = false) {
    const c = canvas.getContext("2d");
    const sky = background(false), grid = background(true);
    const trail = [];
    function plates(front) {
        for (let i = 0; i < game.players; i++) {
            const n = game.paddles[i];
            surface(c, n, colors[i], front);
            if ((depth(n) >= 0) === front)
                marker(c, n, colors[i], 10);
        }
    }
    return (moving) => {
        c.drawImage(sky, 0, 0);
        plates(false);
        const live = game.missed === null;
        const aim = live ? game.target : null;
        if (game.next && live) {
            c.setLineDash([8, 12]);
            c.lineWidth = 2.5;
            c.strokeStyle = "#fff3b9a0";
            c.beginPath();
            c.moveTo(...project(game.position));
            c.lineTo(...project(game.next));
            c.stroke();
            c.setLineDash([]);
            if (!aim || aim !== game.next)
                circle(c, ...project(game.next), 10, "#c9d8fa");
        }
        if (!moving)
            trail.length = 0;
        trail.forEach((v, i) => {
            c.globalAlpha = (i + 1) / 24;
            circle(c, ...project(v), 4 + i * .8, gold, true);
        });
        c.globalAlpha = 1;
        if (moving)
            trail.push(game.position);
        if (trail.length > 13)
            trail.shift();
        c.drawImage(grid, 0, 0);
        plates(true);
        const caught = !!aim && covers(game.paddles[game.defending], aim);
        if (aim)
            marker(c, aim, caught ? "#78ffbd" : gold, 16);
        const [x, y] = project(game.position);
        c.shadowColor = "#ffce57";
        c.shadowBlur = 28;
        circle(c, x, y, 17 + depth(game.position) * 5, gold, true);
        c.shadowBlur = 0;
        circle(c, x - 4, y - 4, 7, "#fffcec", true);
        if (poster)
            return;
        for (let i = 0; i < 2; i++) {
            const cx = i ? 1336 : 164, color = colors[i];
            const n = game.paddles[i];
            const target = game.defending === i ? aim : null;
            c.textAlign = "center";
            c.font = "bold 27px monospace";
            c.fillStyle = color;
            c.fillText(i ? game.players === 1 ? "AUTO WALL" : "P2 / TOP" : "P1 / BOTTOM", cx, 258);
            if (i >= game.players) {
                c.fillStyle = "#bbcadb";
                c.fillText("Auto return", cx, 455);
                continue;
            }
            radar(c, cx, 450, 120, color, n, target ? compass(target) : null, caught);
            c.fillStyle = "#c6d1e8";
            c.font = "22px system-ui";
            c.fillText("Paddle · " + side(n), cx, 298);
            c.font = "bold 26px monospace";
            c.fillStyle = target ? caught ? "#78ffbd" : gold : "#afb7ce";
            c.fillText(target ? caught ? "ON TARGET" : "DEFEND" : "STANDBY", cx, 629);
            if (target) {
                c.font = "22px system-ui";
                c.fillText("Target · " + side(target), cx, 665);
            }
        }
    };
}
function side(n) {
    const d = depth(n);
    return Math.abs(d) < .09 ? "Rim" : d > 0 ? "Front" : "Back";
}
