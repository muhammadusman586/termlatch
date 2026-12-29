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
const view: Grant = {epoch:"1",mode:"view",browserOwnsPty:true}
const typeGrant: Grant = {...view,mode:"type"}
const input: Client = {epoch:"1",t:"input",data: new Uint8Array(1)}
const resize: Client = {epoch:"1",t:"resize",cols:80, rows:24}
const ack: Client = {epoch:"1", t:"ack",seq:2,offset:3}
const tests = [
  !mayControl(undefined, input),
  !mayControl(view, input),
  !mayControl(view, resize),
  !mayControl({...typeGrant,epoch:"2"}, input),
  !mayControl({...typeGrant,browserOwnsPty:false}, resize),
  !mayControl(typeGrant,ack),
  mayControl(typeGrant,input),
  mayControl(typeGrant,resize)
]
if (!tests.every(Boolean)) throw new Error("policy regression")
console.log('PASS',tests.length,'control policy cases')
