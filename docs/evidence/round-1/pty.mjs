import pty from 'node-pty'
import assert from 'node:assert/strict'
import { once } from "node:events"
import { constants, accessSync } from "node:fs"

try {
  accessSync("node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper",constants.X_OK)
  console.log("Helper executable")
} catch {
  console.log("Helper lacks execute permission")
}

function check(file, args, expected) {
  return new Promise((resolve, reject) => {
    const term = pty.spawn(file, args, {
      cols: 80, rows: 24, cwd: process.cwd(), encoding: null,
      env: { PATH: '/usr/bin:/bin', TERM: 'xterm-256color' }
    })
    let out = Buffer.alloc(0)
    const timer = setTimeout(() => {
      term.kill('SIGKILL')
      reject(new Error('Timeout'))
    }, 1500)
    term.onData(data => {
      out = Buffer.concat([out, data])
    })
    term.onExit(({ exitCode }) => {
      clearTimeout(timer)
      console.log({file,exitCode, bytes:out.length,pass: out.equals(expected)})
      assert.equal(exitCode,0)
      assert.deepEqual(out,expected)
      resolve()
    })
  })
}

await check('/bin/stty',['size'], Buffer.from('24 80\r\n'))
await check('/usr/bin/printf',['\\377\\000A'], Buffer.from([255,0,65]))
