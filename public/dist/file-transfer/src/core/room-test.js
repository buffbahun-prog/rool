// This marker travels alongside the SDP inside the existing room message.
// Configure before either browser sets its first local description.
export function disableRoomStun(pc) {
    if (pc.localDescription || pc.iceGatheringState !== "new")
        return false;
    try {
        pc.setConfiguration({ iceServers: [] });
        return pc.getConfiguration().iceServers?.length === 0;
    }
    catch {
        return false;
    }
}
export function markRoomTest(description) {
    return JSON.stringify({ ...JSON.parse(description), roolTest: "no-stun-v1" });
}
export function isRoomTest(description) {
    try {
        return JSON.parse(description)?.roolTest === "no-stun-v1";
    }
    catch {
        return false;
    } // Existing SDP handlers report malformed input.
}
