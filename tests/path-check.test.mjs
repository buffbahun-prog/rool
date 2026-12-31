import test from "node:test";
import assert from "node:assert/strict";
import { PeerTransfer } from "../public/dist/file-transfer/src/core/peer-transfer.js";
import { networkChecks } from "../public/dist/file-transfer/src/core/path-check.js";

for (const method of ["setOffer", "setAnswer"]) {
  test(method + " keeps usable routes after malformed and rejected candidates", async () => {
    const events = [];
    const peer = Object.assign(Object.create(PeerTransfer.prototype), {
      pendingCandidates: [], rejectedRoutes: 0,
      emit(name) { events.push(name); },
      pc: {
        async setRemoteDescription(d) { this.remoteDescription = d; },
        async createAnswer() { return {type:"answer"}; },
        async setLocalDescription(d) { this.localDescription = d; },
        async addIceCandidate({candidate}) {
          events.push(candidate);
          if (candidate === "invalid") throw new Error("rejected");
        }
      }
    });
    const route = candidate => JSON.stringify({candidate});
    await peer.addRemoteCandidate(["bad", "null", route("invalid"), route("lan"), route("lan")]);
    assert.deepEqual(events, []);
    await peer[method]("{}");
    await peer.addRemoteCandidate([route("invalid"), route("later")]);
    assert.deepEqual(events, ["invalid", "lan", ...(method === "setOffer" ? ["answer"] : []), "invalid", "later"]);
    assert.equal(peer.rejectedCandidates, 4);
    assert.equal(peer.pendingCandidates.length, 0);
  });
}

test("pairing report retains only aggregate checks when routes disappear", () => {
  const checks = networkChecks();
  assert.doesNotMatch(checks.failure(), /No usable/);
  checks.sample(new Map());
  assert.match(checks.failure(), /No usable/);
  assert.equal(checks.noPairs(),true);
  const pair = {type:"candidate-pair", requestsSent:3, address:"192.168.1.2"};
  checks.sample([pair, pair]);
  checks.sample([]);
  assert.equal(checks.noPairs(),false);
  assert.match(checks.failure(), /No network checks/);
  assert.match(checks.summary(), /Pairs 2 · Checks sent 6/);
  assert.ok(!checks.summary().includes(pair.address));
  checks.sample([{...pair, responsesReceived:1, requestsReceived:2, state:"succeeded"}]);
  checks.sample([{type:"transport", dtlsState:"failed"}]);
  assert.match(checks.summary(), /Replies 1 · Incoming 2 · DTLS failed/);
  assert.match(checks.failure(), /secure connection/);
});
