import test from "node:test";
import assert from "node:assert/strict";
import { contactInfo, flight, lens } from "../public/dist/file-transfer/src/game/interior.js";
import { Orbit, compass, plate, scale, ballRadius, add } from "../public/dist/file-transfer/src/game/orbit.js";

const near = (a,b) => assert.ok(Math.abs(a-b)<1e-8,a+" vs "+b);

test("inside views keep phone axes and project ball center onto the true wall contact", () => {
    for (const player of [0,1]) for (const [x,y] of [[0,0],[.5,0],[-.2,.4],[.3,-.6]]) {
        const n = plate(player,x,y);
        const [u,v] = lens(scale(n,1-ballRadius));
        near(u,x);
        near(v,y);
    }
});

test("the timing ring predicts the physical contact through returns and automatic bounces", () => {
    for (const players of [1,2]) {
        const game = new Orbit(players);
        assert.equal(contactInfo(game),null);
        game.serve(.32);
        let automatic = 0;
        for (let i=0; i<30; i++) {
            const info = contactInfo(game);
            const axes = [0,0,0,0];
            if (info.direct) [axes[info.player],axes[info.player+2]] = compass(info.at);
            else automatic++;
            const at = add(game.position,game.velocity,info.seconds);
            at.forEach((v,j) => near(v,info.at[j]*(1-ballRadius)));
            let event, steps = 0;
            while (game.contacts===i && steps<500) {
                event = game.tick(axes,true);
                steps++;
            }
            assert.equal(game.contacts,i+1);
            assert.equal(steps,Math.ceil(120*info.seconds));
            if (info.direct) assert.deepEqual(event,{player:info.player,cue:"hit"});
            else assert.equal(event,undefined);
        }
        assert.ok(automatic>0);
    }
});

test("an equator crossing exits and enters at the same bearing on both inside views", () => {
    const path = flight([.2,.3,-.4],plate(0,-.4,.1),0);
    assert.deepEqual(path.map(s => s.side),[1,0]);
    near(path[0].end[1],0);
    near(Math.hypot(...lens(path[0].end)),1);
    assert.deepEqual(lens(path[0].end),lens(path[1].start));
    assert.equal(flight([.1,-.3,.2],plate(0,0,.5),0).length,1);
});
