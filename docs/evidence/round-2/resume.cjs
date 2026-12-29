const assert = require('node:assert/strict')
const { Terminal } = require('@xterm/xterm')
const { make, write, state, tests } = require('./restore.cjs')

async function run() {
  const scenarios = [...tests, ['pending control', ['A\x1b[6n\x1b[?1004h\x1b[?1004l\x1b[6'], ['nX']]]
  for (const [name, past, future] of scenarios) {
    const a = make()
    const b = {term:new Terminal({cols:10, rows:5, scrollback:40, allowProposedApi:true, disableStdin:true})}
    const feedback = []
    b.term.onData(d=>feedback.push(d))
    b.term.onBinary(d=>feedback.push(d))
    for (const event of past) {
      await write(a,event)
      await write(b,event)
    }
    assert.deepEqual(state(a), state(b), name)
    assert.equal(feedback.length,0)
    b.term.options.disableStdin = false
    for (const event of future) {
      await write(a,event)
      await write(b,event)
    }
    assert.deepEqual(state(a), state(b), name)
    if (name === "pending control") assert.equal(feedback.length,1)
    a.term.dispose()
    b.term.dispose()
  }
  console.log('PASS',scenarios.length,'headless-to-frontend cases, no replay output to PTY')
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
