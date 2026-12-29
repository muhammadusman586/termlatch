const assert = require("node:assert/strict")
const { make, data, write, screen, state } = require("./restore.cjs")

async function run() {
  const live = make()
  const stale = make()
  const fresh = make()
  await write(live,"A")
  const pending = write(live,"B")
  const before = live.ser.serialize()
  await pending
  await write(stale, before)
  console.log("snapshot made before callback",screen(stale)[0],"vs",screen(live)[0])
  assert.notDeepEqual(state(live),state(stale))
  const stream = make()
  const journal = []
  const events = ["A","B","\x1b[3","1mC","\r\n123456789界",[9,6],"D","\x1b[2;5r\x1b[5;1H","\r\nE"]
  let processing = Promise.resolve()
  let bytes = 0
  function append(raw) {
    const item = Array.isArray(raw) ? [...raw] : data(raw)
    journal.push({seq:journal.length,offset:bytes,item})
    if (!Array.isArray(item)) bytes+=item.length
    processing = processing.then(() => write(stream,item))
  }

  events.slice(0,3).forEach(append)
  const cut = journal.length
  const prefix = journal.slice(0,cut)
  let expected = 0
  let offset = 0
  async function apply(entry) {
    assert.equal(entry.seq,expected)
    assert.equal(entry.offset,offset)
    await write(fresh,entry.item)
    expected++
    if (!Array.isArray(entry.item)) offset+=entry.item.length
  }

  const transfer = apply(prefix[0])
  events.slice(3,6).forEach(append)
  await transfer
  for (const entry of prefix.slice(1)) await apply(entry)
  const trailing = apply(journal[cut])
  events.slice(6).forEach(append)
  await trailing
  for (const entry of journal.slice(cut+1)) await apply(entry)
  await processing
  assert.deepEqual(state(stream),state(fresh))
  assert.equal(offset,bytes)
  assert.equal(expected,events.length)
  console.log('PASS concurrent prefix + suffix', {cut, expected,offset, rows:screen(fresh)})
  for (const x of [live,stale,fresh,stream]) x.term.dispose()
}

run().catch(err => {
  console.error(err)
  process.exitCode=1
})
