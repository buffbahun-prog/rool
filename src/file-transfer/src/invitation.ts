export type Destination = "Files" | "Chat" | "Games" | "Speed test" | "Sound lab";

export function destination(params: URLSearchParams): Destination {
    if (params.has("games") || params.has("rally")) return "Games";
    if (params.has("clipboard")) return "Chat";
    if (params.has("sound")) return "Sound lab";
    return params.has("benchmark") ? "Speed test" : "Files";
}

export function parseInvitation(text: string, current: Destination, origin: string) {
    let code = text.replace(/\s/g, "");
    if (!/^[a-z0-9]{5}$/i.test(code)) {
        try {
            const link = new URL(text);
            if (link.origin !== origin || !["/", "/file-transfer/"].includes(link.pathname)) return {};
            const target = destination(link.searchParams);
            code = link.searchParams.get(target === "Games" ? "pad" : "roomCode") ?? "";
            if (target === "Speed test" || target === "Sound lab" || !/^[a-z0-9]{5}$/i.test(code)) return {};
            if (current !== target) return {target};
        } catch {
            return {};
        }
    }
    return {code: code.toUpperCase()};
}
