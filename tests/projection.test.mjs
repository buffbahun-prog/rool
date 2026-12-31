import test from "node:test";
import assert from "node:assert/strict";
import { cap, plate, unit } from "../public/dist/file-transfer/src/game/orbit.js";
import { capArc, depth, screenPoint } from "../public/dist/file-transfer/src/game/projection.js";

const near = (a,b) => assert.ok(Math.abs(a-b)<1e-7, a+" vs "+b);
test("the projected paddle border stays on the collision cap at every viewing angle", () => {
    for (let i=0; i<2; i++) for (let a=0; a<2*Math.PI; a+=.15) {
        for (const r of [0,.16,.4,.64,.75]) {
            const n = plate(i,r*Math.cos(a),r*Math.sin(a));
            const [cx,cy] = screenPoint(n);
            near(cx*cx+cy*cy+depth(n)**2,1);
            for (const front of [false,true]) {
                const arc = capArc(n,cap,front);
                if (!arc) {
                    assert.ok((front ? -1 : 1)*depth(n)>=Math.sin(cap));
                    continue;
                }
                for (let j=0; j<=16; j++) {
                    const [x,y] = arc.point(arc.start+(arc.end-arc.start)*j/16);
                    const z = (front?1:-1)*Math.sqrt(Math.max(0,1-x*x-y*y));
                    near(x*Math.hypot(cx,cy)+z*depth(n),Math.cos(cap));
                    if (arc.horizon && (j===0 || j===16)) {
                        near(x,Math.cos(arc.horizon));
                        near(x*x+y*y,1);
                    }
                }
            }
        }
    }
});

test("edge-on paddles retain a curved strip up to the silhouette on both sides", () => {
    const n = unit([1,0,0]);
    for (const front of [false,true]) {
        const arc = capArc(n,cap,front);
        near(arc.horizon,cap);
        const [x,y] = arc.point((arc.start+arc.end)/2);
        near(x,Math.cos(cap));
        near(y,0);
        assert.ok(1-x>.07);
    }
});
