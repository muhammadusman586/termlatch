import xterm from '@xterm/xterm'
import assert from 'node:assert/strict'

function buildTerminal() {
  const term = new xterm.Terminal({cols:80, rows:24, scrollback:0})
  const replies = []
  term.onData(data => replies.push(data))
  const feed = bytes => new Promise(resolve => term.write(bytes,resolve))
  const screen = () => term.buffer.active.getLine(0)?.translateToString(true)
  return {term, replies, feed, screen}
}

const a = buildTerminal()
const b = buildTerminal()
const c = buildTerminal()
const first = Buffer.from([0x58,0xe2])
const tail = Buffer.from([0x82,0xac,0x59])
await a.feed(first)
await a.feed(tail)
await b.feed(tail)
await c.feed(Buffer.concat([first, tail]))
assert.equal(a.screen(), "X€Y")
assert.notEqual(a.screen(), b.screen())
assert.equal(a.screen(), c.screen())
console.log({resumed:a.screen(),newWindow:b.screen(),fromStart:c.screen()})
await a.feed('\x1b[6n')
await c.feed('\x1b[6n')
assert.equal(a.replies.length, 1)
assert.deepEqual(c.replies,a.replies)
console.log('replies to one status request without typing',a.replies.length+c.replies.length)
for (const client of [a,b,c]) client.term.dispose()
