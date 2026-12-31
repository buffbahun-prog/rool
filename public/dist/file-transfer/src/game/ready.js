// Each controller repeats its own ticket with steering packets until the
// host advances it. A delayed packet cannot vote for the next round.
export class ReadyGate {
    constructor(count) {
        this.votes = new Set();
        this.tickets = Array(count).fill(1);
    }
    ticket(player) { return this.tickets[player]; }
    voted(player) { return this.votes.has(player); }
    get complete() { return this.votes.size === this.tickets.length; }
    accept(player, ticket) {
        if (!Number.isSafeInteger(ticket) || ticket !== this.ticket(player) || this.voted(player))
            return false;
        this.votes.add(player);
        return true;
    }
    reset(player) {
        this.tickets[player]++;
        this.votes.delete(player);
    }
    advance() {
        this.tickets.forEach((_, i) => this.reset(i));
    }
}
