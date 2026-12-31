import test from "node:test";
import assert from "node:assert/strict";
import { Orbit, plate, cap, covers, compass, fromCompass, reflect, dot, unit, ballRadius } from "../public/dist/file-transfer/src/game/orbit.js";

const near = (a,b) => assert.ok(Math.abs(a-b)<1e-8, a+" vs "+b);
const idle = [0,0,0,0];
function aim(game) {
    const axes = [...idle];
    if (game.target) [axes[game.defending],axes[game.defending+2]] = compass(game.target);
    return axes;
}

test("oblique tangent reflection reverses the normal and keeps both tangential components", () => {
    const n = unit([1,2,-3]), v = [4,3,2];
    const out = reflect(v,n);
    near(dot(n,out),-dot(n,v));
    near(dot([2,-1,0],out),dot([2,-1,0],v));
    near(dot([3,0,1],out),dot([3,0,1],v));
    near(dot(out,out),dot(v,v));
});

test("each curved plate stays in its hemisphere and can reach every meridian up to the seam", () => {
    for (const i of [0,1]) for (let a=0; a<6.28; a+=.13) {
        for (const r of [0,.4,.8,1]) {
            const point = [Math.cos(a)*r,Math.sin(a)*r];
            const p = plate(i,...point), n = fromCompass(point,i);
            near(dot(p,p),1);
            assert.ok(p[1]*(i?1:-1)>=Math.sin(cap)-1e-10);
            assert.ok(covers(p,n));
            compass(n).forEach((v,j) => near(v,point[j]));
        }
    }
});

test("repeated contacts on the returning player's side stay live until the opponent misses", () => {
    const game = new Orbit(2);
    game.position = [0,ballRadius-1+.0001,0];
    game.velocity = [.97,-.25,0];
    const first = game.tick(idle,true);
    assert.deepEqual(first,{player:0,cue:"hit"});
    let auto = 0;
    for (let i=0; i<2000 && game.missed===null; i++) {
        const prev = game.contacts;
        const event = game.tick(idle,true);
        if (prev!==game.contacts && !event) auto++;
        if (event) assert.deepEqual(event,{player:1,cue:"loss"});
    }
    assert.ok(auto>=2);
    assert.equal(game.missed,1);
    assert.equal(game.hits,1);
    assert.equal(game.tick(idle,true),undefined);
});

test("solo far hemisphere reflects automatically, only a missed bottom return ends play", () => {
    const game = new Orbit(1);
    game.serve(.23,true);
    for (let i=0; i<2000 && (!game.hits || game.defending===1); i++) game.tick(aim(game),true);
    assert.equal(game.hits,1);
    assert.equal(game.defending,0);
    for (let i=0; i<2000 && game.missed===null; i++) {
        const [x,z] = game.target ? compass(game.target) : [.1,.2];
        game.tick([x>0?-1:1,0,z>0?-1:1,0],true);
    }
    assert.equal(game.missed,0);
});

test("predicted targets support long 3D rallies with alternating defenders and bounded motion", () => {
    for (const players of [1,2]) for (const seed of [-.49,-.23,0,.12,.34,.499]) {
        const game = new Orbit(players);
        game.serve(seed,true);
        const start = game.position;
        game.tick(idle,false);
        assert.equal(game.position,start);
        let previous;
        for (let i=0; i<24000 && game.hits<40; i++) {
            const event = game.tick(aim(game),true);
            assert.ok(Math.hypot(...game.position) <= 1-ballRadius+1e-9);
            if (!event) continue;
            assert.equal(event.cue,"hit");
            if (players===2) assert.notEqual(event.player,previous);
            previous = event.player;
        }
        assert.equal(game.hits,40);
    }
});
