import test from "node:test";
import assert from "node:assert/strict";
import { Rally, width, height, half, radius, inset, tilt, roll } from "../public/dist/file-transfer/src/game/engine.js";

test("Solo always returns off the far wall with no phantom player or point", () => {
    for (const x of [radius, 117, 500, 920, width - radius]) {
        const game = new Rally(1);
        Object.assign(game,{x,y:75,vy:-400});
        for (let n=0; n<32; n++) game.tick([0],true);
        assert.equal(game.missed,null);
        assert.equal(game.hits,0);
        assert.ok(game.y > 48 && game.vy > 0);
    }
});

test("solo only ends on a bottom miss and a rematch resets the ball", () => {
    const game = new Rally(1);
    game.serve(1);
    for (let n=0;n<200;n++) game.tick([0],true);
    assert.equal(game.missed,0);
    game.serve(-1,true);
    assert.equal(game.missed,null);
    assert.equal(game.hits,0);
    assert.ok(game.vy>0 && game.vx<0);
    assert.equal(game.y,height/2);
});

test("Versus detects the losing player and allows both paddles to return the ball", () => {
    for(const i of [0,1]) {
        const game = new Rally(2);
        const side = i===0?1:-1;
        const face = i===0?height-inset-radius:inset+radius;
        Object.assign(game,{y:face,vy:side*410,x:545});
        game.tick([0,0],true);
        assert.equal(game.hits,1);
        assert.ok(game.vy*side<0 && game.vx>0);
        Object.assign(game,{y:face,vy:side*410,x:80});
        for(let n=0;n<8;n++) game.tick([0,0],true);
        assert.equal(game.missed,i);
    }
});

test("ball edges graze corners, side walls reflect and pause freezes play", () => {
    const game = new Rally(1);
    Object.assign(game,{y:height-inset-radius,vy:390,x:500+half+5});
    game.tick([0],true);
    assert.equal(game.hits,1);
    game.x=radius+1;game.vx=-400;
    game.tick([0],true);
    assert.ok(game.vx>0 && game.x>=radius);
    const pos=[game.x,game.y];
    for(let n=0;n<100;n++) game.tick([1],false);
    assert.deepEqual([game.x,game.y],pos);
    assert.ok(game.paddles[0] <= width-half);
});

test("tilt is centered, bounded, and adapts to screen rotation", () => {
    assert.equal(tilt(1),0);
    assert.equal(tilt(-80),-1);
    assert.equal(tilt(80),1);
    assert.equal(tilt(NaN),0);
    assert.ok(Math.abs(roll(0,20,0)-20)<0.001);
    assert.ok(Math.abs(roll(20,0,90)-20)<0.001);
    assert.ok(Math.abs(roll(20,0,270)+20)<0.001);
});

test("long solo rallies accelerate up to the speed cap without ending at the top", () => {
    const game = new Rally(1);
    game.serve(1);
    for(let n=0;n<8000;n++) {
        game.tick([(game.x-width/2)/(width/2-half)],true);
        assert.ok(Math.hypot(game.vx,game.vy) <= 950.001);
    }
    assert.equal(game.missed,null);
    assert.ok(game.hits>30);
});

import { PadCues, cueReceiver } from "../public/dist/file-transfer/src/game/feedback.js";

test("both paddles emit one cue on contact or loss, never on solo wall bounces", () => {
    for (const player of [0, 1]) {
        for (const hit of [true, false]) {
            const game = new Rally(2);
            game.x = hit ? width / 2 : 40;
            game.y = player ? inset : height - inset;
            game.vy = player ? -400 : 400;
            assert.deepEqual(game.tick([0,0], true), {player, cue: hit ? "hit" : "loss"});
            assert.equal(game.tick([0,0], true), undefined);
        }
    }
    const solo = new Rally(1);
    solo.y = radius;
    solo.vy = -400;
    assert.equal(solo.tick([0], true), undefined);
    assert.ok(solo.vy > 0);
    solo.y = height - inset;
    solo.x = 40;
    assert.deepEqual(solo.tick([0], true), {player: 0, cue: "loss"});
});

test("feedback stays local to each player and ignores duplicate, stale and expired cues", () => {
    const pads = [new PadCues(), new PadCues()];
    const effects = [[], []];
    const receivers = effects.map(log => cueReceiver(cue => log.push(cue)));
    function sync(now) {
        pads.forEach((pad,i) => {
            const [, , id, cue] = JSON.parse(pad.packet(i, "status", now));
            receivers[i](id, cue);
        });
    }
    pads[0].record("hit", 0);
    sync(55);
    sync(60);
    pads[1].record("loss", 100);
    sync(100);
    sync(500);
    assert.deepEqual(effects, [["hit"], ["loss"]]);
    pads[0].record("hit", 600);
    sync(850);
    receivers[0](2, "hit");
    receivers[0](1, "loss");
    pads[1].clear();
    sync(900);
    assert.deepEqual(effects, [["hit"], ["loss"]]);
    pads[1].record("hit", 1000);
    sync(1000);
    assert.deepEqual(effects[1], ["loss", "hit"]);
});

import { ReadyGate } from "../public/dist/file-transfer/src/game/ready.js";

test("solo starts on one tap and requires a new tap for the rematch", () => {
    const gate = new ReadyGate(1);
    assert.equal(gate.complete, false);
    const first = gate.ticket(0);
    assert.ok(gate.accept(0, first));
    assert.ok(gate.complete);
    gate.advance();
    assert.equal(gate.accept(0, first), false);
    assert.equal(gate.complete, false);
    assert.ok(gate.accept(0, gate.ticket(0)));
    assert.ok(gate.complete);
});

test("both phones confirm each round independently, even after duplicate and delayed packets", () => {
    const gate = new ReadyGate(2);
    for (const first of [1, 0]) {
        const other = 1 - first;
        const ticket = gate.ticket(first);
        assert.ok(gate.accept(first, ticket));
        assert.equal(gate.accept(first, ticket), false);
        assert.equal(gate.accept(other, ticket - 1), false);
        assert.equal(gate.complete, false);
        gate.reset(first);
        assert.equal(gate.accept(first, ticket), false);
        assert.ok(gate.accept(other, gate.ticket(other)));
        assert.equal(gate.complete, false);
        assert.ok(gate.accept(first, gate.ticket(first)));
        assert.ok(gate.complete);
        gate.advance();
        assert.equal(gate.complete, false);
    }
});

test("landscape roll ignores the short axis and reverses when the phone flips", () => {
    assert.ok(Math.abs(roll(0, 35, 90)) < 0.001);
    assert.ok(Math.abs(roll(18, 35, 90) - 18) < 0.001);
    assert.ok(Math.abs(roll(-18, 35, -90) - 18) < 0.001);
});
