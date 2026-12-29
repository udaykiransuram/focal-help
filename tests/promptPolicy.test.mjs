import {test} from 'node:test'
import assert from 'node:assert/strict'
import {promptPolicy} from '../src/promptPolicy.ts'

const guest = {status:'noWallet', free:{session:{}, left:3}}

test('prepared guest questions wait for a deliberate send after AI Connect loads', () => {
  assert.equal(promptPolicy({status:'checking'}, 'How do I pair?'), 'wait')
  assert.equal(promptPolicy(guest, 'How do I pair?'), 'review')
  assert.equal(promptPolicy({status:'noWallet',free:{session:{},left:null}}, 'Step 1'), 'review')
  assert.equal(promptPolicy(guest), 'compose')
  assert.equal(promptPolicy(guest, ''), 'compose')
})

test('the SDK handles signed-in, unavailable and exhausted sessions normally', () => {
  for (const state of [{status:'connected'}, {status:'noWallet'}, {status:'disconnected'},
    {status:'noWallet',free:{left:0,ended:'free_used'}}]) {
    assert.equal(promptPolicy(state, 'Question'), 'ask')
  }
})
