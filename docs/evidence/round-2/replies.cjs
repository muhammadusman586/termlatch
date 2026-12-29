const { Terminal: Headless } = require("@xterm/headless")
const { Terminal: Frontend } = require("@xterm/xterm")
const { write } = require("./restore.cjs")
const assert = require("node:assert/strict")

function mute(term) {
  const yes = () => true
  for (const id of [
    { final: 'n' },
    { prefix: '?', final: 'n' },
    { final: 'c' },
    { prefix: '>', final: 'c' },
    { prefix: '=', final: 'c' },
    { intermediates: '$', final: 'p' },
    { prefix: '?', intermediates: '$', final: 'p' },
  ]) term.parser.registerCsiHandler(id,yes)
  term.parser.registerDcsHandler({intermediates:'$',final:'q'},yes)
}

const queries = {
  base: '\x1b[6n\x1b[5n\x1b[c\x1b[>c\x1b[?6n\x1b[?2004$p\x1bP$qm\x1b\\\x1b]10;?\x07',
  focus: '\x1b[?1004h',
  colours: '\x1b]4;1;?\x07\x1b]10;?\x07\x1b]11;?\x07\x1b]12;?\x07',
  windows: '\x1b[14t\x1b[16t\x1b[18t',
  kitty: '\x1b[?u',
  mouse: '\x1b[?1003h\x1b[?1006h',
}

async function run(Terminal, withWindows, disableStdin) {
  const term = new Terminal({
    cols: 40, rows: 6, allowProposedApi:true,
    disableStdin,
    windowOptions: withWindows ? {
      getWinSizePixels: true, getCellSizePixels: true, getWinSizeChars:true
    } : {}
  })
  mute(term)
  const log = {}
  const replies = []
  term.onData(value => replies.push(value))
  term.onBinary?.(value => replies.push(value))
  for (const [key,query] of Object.entries(queries)) {
    await write({term},query)
    log[key] = replies.splice(0)
  }
  term.input("ls\r")
  log.manual = replies.splice(0)
  term.input('\x1b[1;1R')
  log.indistinguishable = replies.splice(0)
  console.log(Terminal===Headless?'headless':'frontend-no-DOM', {withWindows,disableStdin},JSON.stringify(log))
  assert.deepEqual(log.base,[])
  if (disableStdin) assert(Object.values(log).every(a=>a.length===0))
  if (withWindows && !disableStdin) assert.deepEqual(log.windows,['\x1b[8;6;40t'])
  term.dispose()
}

async function main() {
  for (const Terminal of [Headless,Frontend]) {
    await run(Terminal,false,false)
    await run(Terminal,true,false)
    await run(Terminal,true,true)
  }
}

main().catch(error=>{
  console.error(error)
  process.exitCode=1
})
