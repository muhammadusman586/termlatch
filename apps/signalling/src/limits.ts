export const lifetime = 300_000;

export class Admission {
  private active = 0;
  private routes = new Map<string, { until: number; registered: boolean }>();

  route(ip: string, room: string, register: boolean, now = Date.now()) {
    for (const [key, entry] of this.routes) {
      if (now >= entry.until) this.routes.delete(key);
    }
    const entry = this.routes.get(room);
    if (entry && !register) return true;
    if (entry?.registered || !this.allow(ip, "rooms", now)) return false;
    if (!entry && this.routes.size >= 64) return false;
    this.routes.set(room, { until: now + lifetime, registered: register });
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
