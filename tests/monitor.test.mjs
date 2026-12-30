import {test} from 'node:test'
import assert from 'node:assert/strict'
import {monitor} from '../scripts/monitor.mjs'

async function run(outcomes) {
  const logs = []
  const waits = []
  let calls = 0
  const ok = await monitor(async () => {
    const result = outcomes[calls++]
    if (result) throw new Error(result)
  }, ms => waits.push(ms), line => logs.push(line))
  return {ok, logs, waits, calls}
}

test('a healthy production check needs no retry or alert', async () => {
  const r = await run([null])
  assert.equal(r.ok, true)
  assert.equal(r.calls, 1)
  assert.deepEqual(r.waits, [])
  assert.doesNotMatch(r.logs.join(' '), /::error/)
})

test('an isolated timeout is retried once without sending a failure alert', async () => {
  const r = await run(['Search', null])
  assert.equal(r.ok, true)
  assert.equal(r.calls, 2)
  assert.deepEqual(r.waits, [20_000])
  assert.doesNotMatch(r.logs.join(' '), /::error/)
})

test('two failed probes fail the job with one sanitized incident annotation', async () => {
  for (const failure of ['Home', 'Guide', 'TensorPass', 'Remote', 'Diagnostics', 'private visitor details']) {
    const r = await run(['private details', failure])
    assert.equal(r.ok, false)
    assert.equal(r.calls, 2)
    assert.equal(r.logs.filter(line => line.startsWith('::error ')).length, 1)
    assert.doesNotMatch(r.logs.join(' '), /private|visitor|details/)
    assert.ok(r.logs.at(-1).includes(failure.includes('private') ? 'Monitor' : failure))
  }
})
