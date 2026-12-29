const assert = require('node:assert/strict')
const { isDeepStrictEqual } = require('node:util')
const { Terminal } = require('@xterm/headless')
const { SerializeAddon } = require('@xterm/addon-serialize')

function make() {
  const term = new Terminal({cols: 10, rows: 5, allowProposedApi: true, scrollback: 40})
  const ser = new SerializeAddon()
  term.loadAddon(ser)
  return {term, ser}
}

function data(d) {
  return Buffer.isBuffer(d) ? d : Buffer.from(d)
}

function write(x, item) {
  if (Array.isArray(item)) {
    x.term.resize(...item)
    return Promise.resolve()
  }
  return new Promise(resolve => x.term.write(data(item), resolve))
}

function screen(x) {
  const b = x.term.buffer.active
  return Array.from({length: x.term.rows}, (_,i) => b.getLine(b.baseY+i)?.translateToString(true))
}

function state(x) {
  const t = x.term
  const b = t.buffer.active
  const lines = Array.from({length: b.length}, (_, i) => {
    const line = b.getLine(i)
    return {
      wrap: line.isWrapped,
      cells: Array.from({length:t.cols}, (_,j) => {
        const c = line.getCell(j)
        return [c.getChars(),c.getWidth(),c.getFgColor(),c.getBgColor(),c.isBold(),c.isInverse()]
      })
    }
  })
  return {cols:t.cols,rows:t.rows,type:b.type,cur:[b.cursorX,b.cursorY],modes:t.modes, lines}
}

const tests = [
  ['incomplete CSI', ['A\x1b[3'], ['1mB']],
  ['incomplete UTF8', [data('X€').subarray(0,2)], [data('€Y').subarray(1)]],
  ['incomplete OSC', ['A\x1b]0;test'], ['ing\x07B']],
  ['incomplete DCS', ['A\x1bP$q'], ['m\x1b\\B']],
  ['plain wrap', ['abcdefghijklmnopqrstu'], ['ABCDE']],
  ['full margin', ['1234567890'],['AB']],
  ['wide at wrap', ['123456789界你好e\u0301'], ['語']],
  ['scroll region', ['A\r\nB\r\nC\r\nD\r\nE\x1b[2;4r\x1b[4;1H'], ['\r\nZ']],
  ['saved cursor', ['A\x1b7\x1b[4;4HB'], ['\x1b8C']],
  ['alternate screen', ['abc\x1b[?1049h\x1b[Hvim\x1b[?2004h\x1b[?1h'],['\x1b[?1049lQ']],
  ['resize', ['12345界好ABC', [8,4], 'X'], [[13,7], 'Z']],
  ['origin', ['A\x1b[2;4r\x1b[?6h\x1b[3;3HB'], ['Q']]
]

async function runCase([name, past, future]) {
  const live = make()
  const restored = make()
  const replay = make()
  for (const event of past) await write(live,event)
  restored.term.resize(live.term.cols,live.term.rows)
  await write(restored, live.ser.serialize())
  for (const event of past) await write(replay,event)
  assert.deepEqual(state(live),state(replay))
  const initial = isDeepStrictEqual(state(live),state(restored))
  for (const event of future) {
    for (const x of [live,restored,replay]) await write(x,event)
  }
  assert.deepEqual(state(live),state(replay))
  const end = isDeepStrictEqual(state(live),state(restored))
  console.log(name, 'serial initial/after', initial, end, 'replay ok', end?'':JSON.stringify([screen(live),screen(restored)]))
  for (const x of [live,restored,replay]) x.term.dispose()
}

async function run() {
  for (const t of tests) await runCase(t)
}

if (require.main===module) run().catch(e => {
  console.error(e)
  process.exitCode=1
})

module.exports = { make, data, write, screen, state, tests }
