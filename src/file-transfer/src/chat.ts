const el = (id: string) => document.getElementById(id)!;
const list = el("messages");
const jump = el("chatJump");
const clock = new Intl.DateTimeFormat(undefined, {hour: "numeric", minute: "2-digit"});
const board = el("clipBoard");
let host = false;
let typingTimer = 0;
let follow = true;

function bottom() {
    list.scrollTop = list.scrollHeight;
    follow = true;
    jump.hidden = true;
}
jump.onclick = bottom;
list.onscroll = () => {
    follow = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    if (follow) jump.hidden = true;
};
new ResizeObserver(() => { if (follow) bottom(); }).observe(list);

function viewport() {
    const view = window.visualViewport;
    if (!view || board.hidden) return;
    board.style.setProperty("--chat-height", view.height + "px");
    board.style.setProperty("--chat-top", view.offsetTop + "px");
}
window.visualViewport?.addEventListener("resize", viewport);
window.visualViewport?.addEventListener("scroll", viewport);

export function openChat(isHost: boolean) {
    host = isHost;
    document.body.classList.add("inChat");
    board.hidden = false;
    viewport();
    bottom();
}

export function clearChat() {
    list.replaceChildren();
    el("chatEmpty").hidden = false;
    bottom();
}

export function showTyping(active: boolean) {
    clearTimeout(typingTimer);
    el("typing").hidden = !active;
    if (active) typingTimer = window.setTimeout(() => showTyping(false), 3200);
}

async function copy(text: string, content: HTMLElement, button: HTMLButtonElement) {
    try {
        await navigator.clipboard.writeText(text);
        button.textContent = "Copied";
        setTimeout(() => { button.textContent = "Copy"; }, 1600);
    } catch {
        const range = document.createRange();
        range.selectNodeContents(content);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        el("clipSent").textContent = "Text selected. Use your device’s Copy command.";
    }
}

export function bubble(text: string, id: number, mine: boolean) {
    const item = document.createElement("article");
    item.className = mine ? "bubble mine" : "bubble";
    // Concurrent sends can have equal clocks. Put the host first on both screens.
    const order = id * 2 + Number(host !== mine);
    item.dataset.order = String(order);
    const content = document.createElement("div");
    content.className = "messageText";
    content.dir = "auto";
    content.textContent = text;
    const meta = document.createElement("div");
    meta.className = "bubbleMeta";
    const author = document.createElement("b");
    author.textContent = mine ? "You" : "Peer";
    const stamp = document.createElement("time");
    const date = new Date();
    stamp.dateTime = date.toISOString();
    stamp.title = date.toLocaleString();
    stamp.textContent = clock.format(date);
    const delivery = document.createElement("span");
    if (mine) delivery.textContent = "Sending…";
    const action = document.createElement("button");
    action.textContent = "Copy";
    action.onclick = () => void copy(text, content, action);
    meta.appendChild(author);
    meta.appendChild(stamp);
    if (mine) meta.appendChild(delivery);
    meta.appendChild(action);
    item.appendChild(content);
    item.appendChild(meta);
    let before: Element | null = null;
    let prev = list.lastElementChild;
    while (prev && Number(prev.getAttribute("data-order")) > order) {
        before = prev;
        prev = prev.previousElementSibling;
    }
    el("chatEmpty").hidden = true;
    list.insertBefore(item, before);
    if (follow || mine) bottom();
    else jump.hidden = false;
    return delivery;
}
