import test from "node:test";
import assert from "node:assert/strict";
import { classic, framing, surfacePath, transform, transition } from "../public/dist/file-transfer/src/game/camera.js";
import { dot, fromCompass, plate } from "../public/dist/file-transfer/src/game/orbit.js";
import { depth, screenPoint } from "../public/dist/file-transfer/src/game/projection.js";

const near = (a,b) => assert.ok(Math.abs(a-b)<1e-8, a+" vs "+b);

test("camera rotation preserves plate coverage and does not rotate phone inputs", () => {
    const p = plate(0,.25,-.3);
    const target = fromCompass([.3,-.6],0);
    const original = [...p];
    for (const angle of [classic,{yaw:.45,pitch:.66},{yaw:-.8,pitch:-.92}]) {
        const rotate = transform(angle);
        near(dot(p,target),dot(rotate(p),rotate(target)));
        near(Math.hypot(...rotate(p)),1);
    }
    assert.deepEqual(p,original);
    assert.deepEqual(transform(classic)(target),target);
});

test("auto keeps the landing spot off the rim for both hemispheres", () => {
    let previous = classic;
    for (let i=0;i<2;i++) for (let a=0;a<Math.PI*2;a+=.09) {
        for (const r of [0,.25,.6,.95,1]) {
            const n = fromCompass([r*Math.cos(a),r*Math.sin(a)],i);
            const p = plate(i,.5*Math.sin(a),-.6*Math.cos(a));
            previous = framing(n,p,previous);
            assert.ok(Math.abs(depth(transform(previous)(n)))>.35);
        }
    }
});

test("a target hidden behind the paddle separates from its false overlap", () => {
    const n = plate(0,0,-.6);
    const p = plate(0,0,.6);
    const view = framing(n,p,{yaw:0,pitch:0});
    const rotate = transform(view);
    const [x,y] = screenPoint(rotate(p));
    const [u,v] = screenPoint(rotate(n));
    assert.ok(Math.hypot(x-u,y-v)>.4);
});

test("the movement guide hugs the surface and the camera stops at its destination", () => {
    const a = plate(1,-.4,.6), b = plate(1,.5,-.3);
    const path = surfacePath(a,b);
    near(dot(a,path[0]),1);
    near(dot(b,path.at(-1)),1);
    for (const v of path) near(dot(v,v),1);
    const end = {yaw:-.45,pitch:-.6};
    const settled = transition(classic,end,2);
    near(settled.pitch,end.pitch);
    near(settled.yaw,end.yaw);
});
