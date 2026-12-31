import test from "node:test";
import assert from "node:assert/strict";
import { selectedRoute } from "../public/dist/file-transfer/src/core/selected-route.js";

function sample() {
    return new Map([
        ["unused", {type:"candidate-pair",id:"unused",state:"succeeded",nominated:true}],
        ["pair", {type:"candidate-pair",id:"pair",localCandidateId:"local",remoteCandidateId:"remote",currentRoundTripTime:.0175}],
        ["transport", {type:"transport",selectedCandidatePairId:"pair"}],
        ["local", {candidateType:"host",address:"192.168.0.3",port:33000,protocol:"udp",networkType:"wifi",usernameFragment:"secret"}],
        ["remote", {candidateType:"srflx",ip:"2001:db8::1",port:32000,relatedAddress:"secret"}]
    ]);
}

test("report uses the selected route, including RTT, and only exposes diagnostic fields", () => {
    const stats = sample();
    const {route,latency} = selectedRoute(stats);
    assert.match(route,/host · 192\.168\.0\.3:33000/);
    assert.match(route,/srflx · \[2001:db8::1\]:32000/);
    assert.match(route,/UDP/);
    assert.match(route,/wifi/);
    assert.doesNotMatch(route,/secret/);
    assert.equal(latency,"17.5 ms");
});

test("does not infer selection from nomination or success", () => {
    const stats = sample();
    stats.delete("transport");
    assert.equal(selectedRoute(stats),undefined);
    stats.get("pair").selected = true;
    stats.get("pair").currentRoundTripTime = 0;
    assert.equal(selectedRoute(stats).latency,"0.0 ms");
});

test("browser redaction and missing counters are explicit", () => {
    const stats = sample();
    stats.set("local",{address:"secret.local",candidateType:"prflx"});
    stats.delete("remote");
    delete stats.get("pair").currentRoundTripTime;
    const {route,latency} = selectedRoute(stats);
    assert.match(route,/prflx · mDNS/);
    assert.match(route,/IP unavailable/);
    assert.doesNotMatch(route,/secret|undefined/);
    assert.equal(latency,"unavailable");
});
