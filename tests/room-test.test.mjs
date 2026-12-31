import test from "node:test";
import assert from "node:assert/strict";
import { disableRoomStun, isRoomTest, markRoomTest } from "../public/dist/file-transfer/src/core/room-test.js";
import { rtcConfig } from "../public/dist/file-transfer/src/core/webrtc.js";

test("the test disables only this room's ICE servers before gathering", () => {
    const peer = {
        iceGatheringState: "new",
        config: rtcConfig,
        setConfiguration(value) { this.config = value; },
        getConfiguration() { return this.config; }
    };
    assert.equal(disableRoomStun(peer),true);
    assert.deepEqual(peer.config.iceServers,[]);
    assert.match(rtcConfig.iceServers[0].urls,/^stun:/);
    peer.iceGatheringState = "gathering";
    assert.equal(disableRoomStun(peer),false);
    peer.iceGatheringState = "new";
    peer.config = rtcConfig;
    peer.setConfiguration = () => {};
    assert.equal(disableRoomStun(peer),false);
    peer.setConfiguration = () => { throw Error("unsupported"); };
    assert.equal(disableRoomStun(peer),false);
});

test("offer and answer carry the test marker outside the SDP and require explicit opt-in", () => {
    for (const type of ["offer","answer"]) {
        const raw = JSON.stringify({type,sdp:"v=0\r\n"});
        assert.equal(isRoomTest(raw),false);
        const marked = markRoomTest(raw);
        assert.equal(isRoomTest(marked),true);
        assert.equal(JSON.parse(marked).sdp,JSON.parse(raw).sdp);
        assert.equal(JSON.parse(marked).type,type);
    }
    assert.equal(isRoomTest("broken"),false);
    assert.equal(isRoomTest('{"roolTest":true}'),false);
});
