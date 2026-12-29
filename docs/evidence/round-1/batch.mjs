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

function forwardDescription(sender, recipient) {
  sender.onGatheringStateChange(state => {
    if (state !== 'complete') return
    const {sdp, type} = sender.localDescription()
    const candidates = sdp.split(/\r?\n/).filter(line => line.startsWith("a=candidate:"))
    assert(candidates.length > 0)
    assert(candidates.every(line => line.split(' ')[4] === "127.0.0.1"))
    recipient.setRemoteDescription(sdp, type)
  })
}

function exchange() {
  forwardDescription(a,b)
  forwardDescription(b,a)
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
