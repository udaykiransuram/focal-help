import {test} from 'node:test'
import assert from 'node:assert/strict'
import {monitorPairing, selectedRelay} from '../scripts/monitor-pairing.mjs'

test('pairing monitor requires a successful selected relay, not merely a gathered candidate', async () => {
  const report = new Map([
    ['relay', {candidateType:'relay'}],
    ['direct', {candidateType:'srflx'}],
    ['pair', {state:'succeeded', localCandidateId:'relay'}],
  ])
  const check = () => selectedRelay({getStats:async () => report})
  assert.equal(await check(), false)
  report.set('transport', {type:'transport', selectedCandidatePairId:'pair'})
  assert.equal(await check(), true)
  report.get('pair').state = 'failed'
  assert.equal(await check(), false)
  report.get('pair').state = 'succeeded'
  report.set('other', {state:'succeeded', localCandidateId:'direct'})
  report.set('transport2', {type:'transport', selectedCandidatePairId:'other'})
  assert.equal(await check(), false)
  report.delete('other')
  assert.equal(await check(), false)
})

test('pairing monitor issues one sanitized alert and never spends a second session on retries', async () => {
  const logs = []
  let calls = 0
  const ok = await monitorPairing(async stage => {
    calls++
    stage('Remote shutter')
    throw new Error('private link\n::warning::123456')
  }, line => logs.push(line), {})
  assert.equal(ok, false)
  assert.equal(calls, 1)
  assert.equal(logs.length, 1)
  assert.match(logs[0], /^::error .*Remote shutter/)
  assert.doesNotMatch(logs[0], /private|warning|123456/)
  await monitorPairing(async stage => {
    stage('private provider response')
    throw new Error()
  }, line => logs.push(line), {})
  assert.match(logs[1], /^::error .*Browser check failed/)
  assert.doesNotMatch(logs[1], /private/)
})

test('pairing monitor refuses debug traces before launch and allows ordinary runs', async () => {
  let calls = 0
  const check = async () => { calls++ }
  for (const flag of ['DEBUG','PWDEBUG','NODE_DEBUG']) {
    assert.equal(await monitorPairing(check, () => {}, {[flag]:'1'}), false)
  }
  assert.equal(calls, 0)
  assert.equal(await monitorPairing(check, () => {}, {}), true)
  assert.equal(calls, 1)
})
