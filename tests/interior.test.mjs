import test from "node:test";
import assert from "node:assert/strict";
import { contactInfo } from "../public/dist/file-transfer/src/game/interior.js";
import { Orbit, compass, ballRadius, add } from "../public/dist/file-transfer/src/game/orbit.js";

const near = (a,b) => assert.ok(Math.abs(a-b)<1e-8,a+" vs "+b);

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
