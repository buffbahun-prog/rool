import { width, height, half, inset, radius } from "./engine.js";
export const colors = ["#ff6246", "#5fddff"];
export function renderer(canvas, game) {
    const c = canvas.getContext("2d");
    c.scale(canvas.width / width, canvas.height / height);
    const trail = [];
    let hits = 0, flash = 0, lastX = 0, lastY = 0;
    function disk(x, y, r) {
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
    }
    function paddle(x, y, length, color) {
        c.fillStyle = color;
        c.shadowBlur = 22;
        c.shadowColor = color;
        c.beginPath();
        c.roundRect(x, y, length, 18, 8);
        c.fill();
        c.shadowBlur = 0;
        c.fillStyle = "#ffffffaa";
        c.fillRect(x + 10, y + 3, length - 20, 2);
    }
    const floor = c.createLinearGradient(0, 0, 0, height);
    floor.addColorStop(0, "#102532");
    floor.addColorStop(0.48, "#11111e");
    floor.addColorStop(1, "#351a21");
    return (live) => {
        c.fillStyle = floor;
        c.fillRect(0, 0, width, height);
        c.fillStyle = "#ffffff0b";
        for (let x = 0; x < width; x += 50)
            c.fillRect(x, 0, 1, height);
        for (let y = 0; y < height; y += 50)
            c.fillRect(0, y, width, 1);
        c.strokeStyle = "#ffffff44";
        c.lineWidth = 2;
        c.setLineDash([12, 10]);
        c.beginPath();
        c.moveTo(0, height / 2);
        c.lineTo(width, height / 2);
        c.stroke();
        c.setLineDash([]);
        c.beginPath();
        c.arc(width / 2, height / 2, 75, 0, 2 * Math.PI);
        c.stroke();
        c.fillStyle = "#ffffff40";
        for (const x of [0, width - 4])
            c.fillRect(x, 0, 4, height);
        paddle(game.paddles[0] - half, height - inset, half * 2, colors[0]);
        if (game.players === 2)
            paddle(game.paddles[1] - half, inset - 18, half * 2, colors[1]);
        else
            paddle(0, -13, width, colors[1]);
        if (!live) {
            trail.length = 0;
            flash = 0;
            hits = game.hits;
            return;
        }
        if (hits !== game.hits) {
            hits = game.hits;
            flash = performance.now() + 220;
            lastX = game.x;
            lastY = game.y;
        }
        const t = (flash - performance.now()) / 220;
        if (t > 0) {
            c.globalAlpha = t;
            c.strokeStyle = "#fff";
            c.beginPath();
            c.arc(lastX, lastY, 12 + (1 - t) * 48, 0, 2 * Math.PI);
            c.stroke();
        }
        c.fillStyle = "#fff6b0";
        trail.forEach(([x, y], i) => {
            c.globalAlpha = (i + 1) / 26;
            disk(x, y, radius * (i + 1) / 11);
        });
        trail.push([game.x, game.y]);
        if (trail.length > 10)
            trail.shift();
        c.globalAlpha = 1;
        c.shadowBlur = 20;
        c.shadowColor = "#ffe073";
        disk(game.x, game.y, radius);
        c.shadowBlur = 0;
    };
}
