import ndc from 'node-datachannel'
import assert from 'node:assert/strict'
import { CompactEncrypt, compactDecrypt } from 'jose'
import { randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'

const opts = { iceServers: [], bindAddress: "127.0.0.1", disableFingerprintVerification: false, maxMessageSize: 16384 }
const agent = new ndc.PeerConnection('agent', opts)
const peer = new ndc.PeerConnection('peer', opts)
const key = randomBytes(32)
const room = randomBytes(16).toString('base64url')
const challenge = randomBytes(16).toString('base64url')
const attempt = randomBytes(16).toString('base64url')
const payload = Buffer.from([0, 65, 244, 255])
const header = { alg: "dir", enc: "A256GCM" }
const fixed = Buffer.from(JSON.stringify(header)).toString("base64url")
const policy = { keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"] }
const seen = new Set()
const awake = Promise.withResolvers()
let incoming
let outgoing
let timer

async function read(token, kind, k = key) {
  assert(token.length < 65536)
  assert(token.startsWith(fixed + ".."))
  const { plaintext } = await compactDecrypt(token, k, policy)
  const msg = JSON.parse(new TextDecoder().decode(plaintext))
  assert.equal(msg.v, 1)
  assert.equal(msg.r, room)
  assert.equal(msg.a, challenge)
  assert.equal(msg.b, attempt)
  assert.equal(msg.type, kind)
  assert(!seen.has(kind))
  seen.add(kind)
  return msg
}

async function sealAndCheck(desc, kind) {
  assert.equal(desc.type, kind)
  assert(desc.sdp.includes("a=fingerprint:sha-256"))
  const candidates = desc.sdp.split(/\r?\n/).filter(line => line.startsWith("a=candidate:"))
  console.log(kind, "candidates", candidates.length)
  assert(candidates.length > 0)
  assert(candidates.every(line => line.split(' ')[4] === "127.0.0.1"))
  const body = { v: 1, r: room, a: challenge, b: attempt, ...desc }
  const token = await new CompactEncrypt(Buffer.from(JSON.stringify(body))).setProtectedHeader(header).encrypt(key)
  await assert.rejects(read(token, kind, randomBytes(32)), { code: "ERR_JWE_DECRYPTION_FAILED" })
  const parts = token.split('.')
  parts[3] = (parts[3].startsWith('x') ? 'y' : 'x') + parts[3].slice(1)
  await assert.rejects(read(parts.join('.'), kind), { code: "ERR_JWE_DECRYPTION_FAILED" })
  await assert.rejects(read(token, 'invalid'))
  const valid = await read(token, kind)
  await assert.rejects(read(token, kind))
  assert.equal(valid.sdp, desc.sdp)
  return valid
}

function gather(pc) {
  return new Promise((resolve) => {
    pc.onGatheringStateChange(state => {
      if (state === 'complete') resolve(pc.localDescription())
    })
  })
}

async function exchange() {
  console.log('libdatachannel', ndc.getLibraryVersion())
  const offer = gather(peer)
  const answer = gather(agent)
  agent.onDataChannel(dc => {
    incoming = dc
    dc.onMessage(m => awake.resolve(m))
  })
  outgoing = peer.createDataChannel("v1")
  outgoing.onOpen(() => outgoing.sendMessageBinary(payload))
  const first = await sealAndCheck(await offer,'offer')
  agent.setRemoteDescription(first.sdp, first.type)
  const second = await sealAndCheck(await answer,'answer')
  peer.setRemoteDescription(second.sdp,second.type)
  const received = await awake.promise
  assert.deepEqual(received, payload)
  const listeners = execFileSync('/usr/sbin/lsof', ['-a','-nP','-p', String(process.pid),'-iUDP','-Fn'],{encoding:'utf8'}).split('\n').filter(x=>x.startsWith('n'))
  assert(listeners.length >= 2 && listeners.every(x => x.startsWith("n127.0.0.1:")))
  console.log("PASS, two authenticated descriptions, role/duplicate/wrong key/tamper rejected, binary delivery, loopback sockets",listeners.length)
}

try {
  await Promise.race([exchange(),new Promise((_,reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')),4000)
  })])
} finally {
  clearTimeout(timer)
  incoming?.close()
  outgoing?.close()
  agent.close()
  peer.close()
  ndc.cleanup()
}
