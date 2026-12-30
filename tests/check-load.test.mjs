import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { schedule, verify } from '../scripts/check-load.mjs'

test('every local load phase replays the same balanced mix of shell and assistant files', () => {
  const paths = ['/', '/sw.js', '/assets/Assistant-abc.js']
  const queue = schedule(paths)
  assert.deepEqual(queue, schedule(paths))
  assert.notDeepEqual(queue, Array(10).fill(paths).flat())
  for (const path of paths) assert.equal(queue.filter(item => item === path).length, 10)
})

test('the load check rejects redirects, HTML fallbacks, truncated files and corrupt data', async () => {
  function check(chunks, statusCode = 200, mime = 'text/javascript; charset=utf-8') {
    const response = Readable.from(chunks.map(part => Buffer.from(part)))
    response.statusCode = statusCode
    response.headers = {'content-type': mime}
    return verify(response, '/sw.js', Buffer.from('worker'))
  }
  await check(['wor', 'ker'])
  await assert.rejects(check([], 302), /HTTP 302/)
  await assert.rejects(check([], 503), /HTTP 503/)
  await assert.rejects(check(['worker'], 200, 'text/html'), /content type/)
  await assert.rejects(check(['wor']), /Truncated/)
  await assert.rejects(check(['wor', 'ked']), /Incorrect data/)
  await assert.rejects(check(['worker', 'extra']), /Incorrect data/)
})
