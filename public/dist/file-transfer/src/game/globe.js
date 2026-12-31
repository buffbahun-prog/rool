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
const depth = ([, y, z]) => .32 * y + .9474 * z;
const project = ([x, y, z]) => [750 + 388 * x, 450 - 388 * (.9474 * y - .32 * z)];
function background() {
    const layer = document.createElement("canvas");
    layer.width = 1500;
    layer.height = 900;
    const c = layer.getContext("2d");
    c.fillStyle = "#080a13";
    c.fillRect(0, 0, 1500, 900);
    for (let i = 0; i < 240; i++) {
        c.fillStyle = i % 4 ? "#909cc64d" : "#ffffff70";
        c.fillRect((i * 409) % 1500, (i * i * 29) % 900, 2, 2);
    }
    const glow = c.createRadialGradient(750, 450, 80, 750, 450, 455);
    glow.addColorStop(0, "#12182b");
    glow.addColorStop(.83, "#1e2943");
    glow.addColorStop(.85, "#415372");
    glow.addColorStop(1, "#080a1300");
    circle(c, 750, 450, 455, "#101624", true);
    c.fillStyle = glow;
    c.fillRect(295, 0, 910, 900);
    // Dim the back of the globe and brighten the front hemisphere grid.
    for (const front of [false, true]) {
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
            c.strokeStyle = ink + (bold ? front ? "cc" : "54" : front ? "55" : "1c");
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
    }
    circle(c, 750, 450, 388, "#9caac7");
    return layer;
}
export function globe(canvas, game, poster = false) {
    const c = canvas.getContext("2d");
    const sky = background();
    const trail = [];
    return (moving) => {
        c.drawImage(sky, 0, 0);
        for (let i = 0; i < 2; i++) {
            const x = i ? 1305 : 195;
            const n = game.paddles[i], color = colors[i];
            const aim = game.defending === i ? game.target : null;
            const caught = !!aim && covers(n, aim);
            if (!poster) {
                c.textAlign = "center";
                c.font = "bold 27px monospace";
                c.fillStyle = color;
                c.fillText(i ? game.players === 1 ? "AUTO WALL" : "P2 / TOP" : "P1 / BOTTOM", x, 266);
                if (i === 1 && game.players === 1) {
                    c.fillStyle = "#bbcadb";
                    c.fillText("Auto return", x, 455);
                    continue;
                }
                radar(c, x, 450, 135, color, n, aim ? compass(aim) : null, caught);
                c.fillStyle = aim ? caught ? "#78ffbd" : gold : "#afb7ce";
                c.fillText(aim ? caught ? "ON TARGET" : "DEFEND" : "STANDBY", x, 650);
            }
            c.save();
            c.globalAlpha = depth(n) < 0 ? .65 : 1;
            ring(n, cap, project, c);
            c.fillStyle = color + "80";
            c.fill();
            c.lineWidth = 5;
            c.strokeStyle = color;
            c.stroke();
            ring(n, cap * .85, project, c);
            c.lineWidth = 2;
            c.stroke();
            c.restore();
        }
        if (game.next && game.missed === null) {
            const target = project(game.next);
            c.setLineDash([8, 12]);
            c.lineWidth = 2;
            c.strokeStyle = "#fff3b970";
            c.beginPath();
            c.moveTo(...project(game.position));
            c.lineTo(...target);
            c.stroke();
            c.setLineDash([]);
            circle(c, ...target, 13, gold);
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
        const [x, y] = project(game.position);
        c.shadowColor = "#ffce57";
        c.shadowBlur = 28;
        circle(c, x, y, 16 + depth(game.position) * 4, gold, true);
        c.shadowBlur = 0;
        circle(c, x - 4, y - 4, 7, "#fffcec", true);
    };
}
