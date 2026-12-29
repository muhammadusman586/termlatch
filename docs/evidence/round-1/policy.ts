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
