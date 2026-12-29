import ndc from 'node-datachannel'
import assert from 'node:assert/strict'
const opts = { iceServers: [], bindAddress: "127.0.0.1", disableFingerprintVerification: false, maxMessageSize: 16384 }
const a = new ndc.PeerConnection('agent', opts)
const b = new ndc.PeerConnection('peer', opts)
const stopped = Promise.withResolvers()
let timer
let channel

function gather(pc) {
  return new Promise(resolve => {
    pc.onGatheringStateChange(state => {
      if (state === 'complete') resolve(pc.localDescription())
    })
  })
}

async function probe() {
  const offer = gather(b)
  const answer = gather(a)
  a.onStateChange(state => {
    if (state === 'failed') stopped.resolve('failed')
    if (state === 'connected') stopped.reject(new Error('Unexpected connection'))
  })
  channel = b.createDataChannel("v1")
  channel.onOpen(() => stopped.reject(new Error('Unexpected open')))
  const desc = await offer
  const invalid = desc.sdp.replace(/a=fingerprint:sha-256 [^\r\n]+/,'a=fingerprint:sha-256 ' + Array(32).fill('00').join(':'))
  assert.notEqual(invalid,desc.sdp)
  a.setRemoteDescription(invalid, 'offer')
  const reply = await answer
  b.setRemoteDescription(reply.sdp, 'answer')
  assert.equal(await stopped.promise, 'failed')
  assert.equal(channel.isOpen(),false)
  console.log('PASS, local zero-fingerprint mismatch => agent failed, data channel never opened')
}

try {
  await Promise.race([probe(),new Promise((_,reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')),4000)
  })])
} finally {
  clearTimeout(timer)
  channel?.close()
  a.close()
  b.close()
  ndc.cleanup()
}
