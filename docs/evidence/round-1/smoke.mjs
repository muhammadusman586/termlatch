import pty from 'node-pty'
import ndc from 'node-datachannel'
import assert from 'node:assert/strict'

const options = { iceServers: [], bindAddress: "127.0.0.1" }
const a = new ndc.PeerConnection('agent', options)
const b = new ndc.PeerConnection('browser', options)
const result = Promise.withResolvers()
const done = Promise.withResolvers()
let timer
let term
let incoming
let dc

function passCandidate(pc, c, m) {
  assert.equal(c.split(' ')[4], '127.0.0.1')
  pc.addRemoteCandidate(c, m)
}

function exchange() {
  a.onLocalDescription((s, t) => b.setRemoteDescription(s, t))
  b.onLocalDescription((s, t) => a.setRemoteDescription(s, t))
  a.onLocalCandidate((c, m) => passCandidate(b, c, m))
  b.onLocalCandidate((c, m) => passCandidate(a, c, m))
  a.onDataChannel(d => {
    incoming = d
    d.onMessage(() => {
      term = pty.spawn('/bin/stty', ['size'], {
        cols: 80, rows: 24, encoding: null, cwd: process.cwd(),
        env: { PATH: '/usr/bin:/bin', TERM: 'xterm-256color' }
      })
      term.onData(x => d.sendMessageBinary(x))
      term.onExit(x => {
        term = undefined
        done.resolve(x.exitCode)
      })
    })
    d.sendMessage('ready')
  })
  dc = b.createDataChannel('pty')
  dc.onMessage(m => {
    if (m === 'ready') dc.sendMessage('test')
    else result.resolve(m)
  })
  return Promise.all([result.promise,done.promise])
}

try {
  const [received,code] = await Promise.race([exchange(),new Promise((_,reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')),3500)
  })])
  assert.equal(code,0)
  assert.equal(received.toString(),'24 80\r\n')
  console.log('PASS loopback fixed stty size over native channel')
} finally {
  clearTimeout(timer)
  term?.kill()
  incoming?.close()
  dc?.close()
  a.close()
  b.close()
  ndc.cleanup()
}
