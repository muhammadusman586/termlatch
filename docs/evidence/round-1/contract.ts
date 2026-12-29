type Cursor = { seq: number; offset: number }
type Size = { cols: number; rows: number }
type Mode = "view" | "type"
type Ticket = { room: string; key: string }
type Ready = { t: "ready"; a: string; b: string; resume?: Cursor }
type Control =
  | { t: "input"; data: Uint8Array }
  | ({ t: "resize" } & Size)

type Client = { epoch: string } & (
  | Control
  | ({ t: "ack" } & Cursor)
  | { t: "pong"; id: number }
)

type Agent =
  | ({ t: "grant"; epoch: string; mode: Mode; ticket?: Ticket } & Size & Cursor)
  | ({ t: "output"; data: Uint8Array } & Cursor)
  | ({ t: "size" } & Size & Cursor)
  | { t: "ping"; id: number }
  | { t: "gap" }
  | { t: "exit"; code: number | null; signal?: number }

type Grant = { epoch: string; mode: Mode; browserOwnsPty: boolean }

function mayControl(g: Grant | undefined, m: Client): boolean {
  return g?.mode === "type" && g.browserOwnsPty && g.epoch === m.epoch &&
    (m.t === "input" || m.t === "resize")
}
