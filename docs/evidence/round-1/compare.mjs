import { spawnSync } from 'node:child_process'
for (const test of ['smoke.mjs','batch.mjs']) {
  const counts = {pass:0, earlyCandidate:0, other:0}
  for (let i=0; i<10; i++) {
    const r = spawnSync(process.execPath, ['--force-node-api-uncaught-exceptions-policy=true','--trace-warnings',test], {encoding:'utf8', timeout:5200})
    if (r.status === 0 && r.stdout.includes('PASS') && !r.stderr) counts.pass++
    else if (r.stderr.includes('Got a remote candidate without remote description')) counts.earlyCandidate++
    else {
      counts.other++
      console.log(r.stderr.slice(-400))
    }
  }
  console.log(test,counts)
  if (counts.other || (test === 'batch.mjs' && counts.earlyCandidate)) process.exitCode = 1
}
