import assert from 'node:assert/strict'
import {test} from 'node:test'
import {makePairLink, readPairLink} from '../src/remote/pairlink.ts'

const production = 'https://focal-help.vercel.app'
const room = Buffer.alloc(16, 255).toString('base64url')
const key = Buffer.alloc(32, 250).toString('base64url')
const route = '#remote/join/' + room + '/' + key

test('QR and clipboard links preserve every byte and keep both values in the fragment', () => {
  for (const origin of [production, 'http://127.0.0.1:4181', 'http://localhost:5173', 'http://[::1]:8080']) {
    for (const base of [origin, origin + '/']) {
      const link = makePairLink(room, key, base)
      assert.equal(link, origin + '/remote#join/' + room + '/' + key)
      assert.deepEqual(readPairLink(origin + '/' + route), {room, key})
      assert.deepEqual(readPairLink(link), {room, key})
      const destination = new URL(link)
      destination.hash = ''
      assert.equal(destination.href, origin + '/remote')
    }
  }
})

test('QR pairing is restricted to the deployment currently open in the browser', t => {
  const origin = 'https://preview.example.net:4433'
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', {value:{origin}, configurable:true})
  t.after(() => previous ? Object.defineProperty(globalThis, 'location', previous) : delete globalThis.location)
  const link = makePairLink(room, key, origin)
  assert.deepEqual(readPairLink(link), {room, key})
  for (const base of [production, 'https://preview.example.net', 'http://localhost', 'https://preview.example.net.example.org']) {
    assert.equal(readPairLink(base + '/' + route), null)
    assert.throws(() => makePairLink(room, key, base), /pairing link/)
  }
})

test('pairing rejects credentials, queries, normalized paths and malformed or noncanonical secrets', () => {
  for (const base of [
    'http://focal-help.vercel.app', '//focal-help.vercel.app', 'https://owner@focal-help.vercel.app',
    'http://localhost.example.net', 'javascript:alert(1)', 'data:text/html,hi', production + '/other',
    production + '/./', production + '/%2e%2e/', production + '//', production + '/?', production + '/?ref=foo',
    production + '/#', ' ' + production, production + '/\n',
  ]) {
    assert.throws(() => makePairLink(room, key, base), /pairing link/)
    assert.equal(readPairLink(base + route), null)
  }
  for (const path of ['/remote?token=abc', '/./remote','/remote/', '/remote?', '/other']) {
    assert.equal(readPairLink(production + path + '#join/' + room + '/' + key), null)
  }
  for (const [r, k] of [
    [room.slice(1), key], [room + 'x', key], [room, key.slice(1)], [room, key + '='],
    [room.slice(0, -1) + 'B', key], [room, key.slice(0, -1) + 'B'],
    [room.replace('_', '/'), key], [room, key.replace('-', '+')],
  ]) {
    assert.throws(() => makePairLink(r, k, production), /pairing link/)
    assert.equal(readPairLink(production + '/#remote/join/' + r + '/' + k), null)
  }
  for (const suffix of ['/', '/extra', '#', ' ', '\n', '?link=1', '%20']) {
    assert.equal(readPairLink(production + '/' + route + suffix), null)
  }
  for (const input of [null, [], '', route, production + '/#remote', production + '/#remote/join/']) {
    assert.equal(readPairLink(input), null)
  }
})
