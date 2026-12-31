// Each controller repeats its own ticket with steering packets until the
// host advances it. A delayed packet cannot vote for the next round.
export class ReadyGate {
    private tickets: number[];
    private votes = new Set<number>();

    constructor(count: 1 | 2) {
        this.tickets = Array(count).fill(1);
    }

    ticket(player: number) { return this.tickets[player]; }
    voted(player: number) { return this.votes.has(player); }
    get complete() { return this.votes.size === this.tickets.length; }

    accept(player: number, ticket: unknown) {
        if (!Number.isSafeInteger(ticket) || ticket !== this.ticket(player) || this.voted(player)) return false;
        this.votes.add(player);
        return true;
    }

    reset(player: number) {
        this.tickets[player]++;
        this.votes.delete(player);
    }

    advance() {
        this.tickets.forEach((_, i) => this.reset(i));
    }
}
