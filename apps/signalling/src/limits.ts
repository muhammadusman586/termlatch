export const lifetime = 300_000;

export class Admission {
  private active = 0;
  private registrations = new Map<string, number>();

  register(ip: string, room: string, now = Date.now()) {
    for (const [id, until] of this.registrations) {
      if (now >= until) this.registrations.delete(id);
    }
    if (
      this.registrations.size >= 64 ||
      this.registrations.has(room) ||
      !this.allow(ip, "rooms", now)
    )
      return false;
    this.registrations.set(room, now + lifetime);
    return true;
  }

  private clients = new Map<string, { until: number; opens: number; rooms: number }>();

  allow(ip: string, kind: "opens" | "rooms", now = Date.now()) {
    for (const [key, client] of this.clients) {
      if (now >= client.until) this.clients.delete(key);
    }
    let client = this.clients.get(ip);
    if (!client) {
      if (this.clients.size >= 256) return false;
      client = { until: now + 60_000, opens: 0, rooms: 0 };
      this.clients.set(ip, client);
    }
    return ++client[kind] <= (kind === "opens" ? 60 : 12);
  }

  enter(ip: string) {
    if (this.active >= 32 || !this.allow(ip, "opens")) return false;
    this.active++;
    return true;
  }

  leave() {
    this.active--;
  }
}
