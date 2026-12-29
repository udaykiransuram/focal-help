import { test } from 'node:test'
import assert from 'node:assert/strict'
import { articles } from '../src/articles.ts'
import { areas } from '../src/diagnosis.ts'
import { hintFor } from '../src/hints.ts'

const guides = areas.flatMap(area => area.options.map(option => option.guide))

test('each walkthrough step has a distinct concise hint with a local source', () => {
  const seen = new Set()
  for (const id of guides) {
    const article = articles.find(item => item.id === id)
    for (const [index, instruction] of article.steps.entries()) {
      const hint = hintFor(id, index)
      assert.ok(hint, id + ' step ' + (index + 1))
      assert.ok(articles.some(source => source.id === hint.guide), hint.guide)
      assert.ok(hint.text.trim() && hint.text.split(/\s+/).length < 35, hint.text)
      assert.notEqual(hint.text, instruction)
      assert.ok(!seen.has(hint.text), hint.text)
      seen.add(hint.text)
    }
    assert.equal(hintFor(id, article.steps.length), undefined)
  }
  assert.equal(seen.size, 32)
})

test('hints require an exact walkthrough ID and a zero-based integer step', () => {
  for (const id of ['setup', 'missing', 'pair ', 'PAIR', '__proto__', 'constructor', ['pair'], null]) {
    assert.equal(hintFor(id, 0), undefined)
  }
  for (const index of [-1, 0.5, NaN, Infinity, '0', 'length', null, undefined]) {
    assert.equal(hintFor('pair', index), undefined)
  }
})

test('memory card hints protect existing photos and never direct someone to erase a card', () => {
  for (const id of ['card', 'format']) {
    const article = articles.find(item => item.id === id)
    for (const index of article.steps.keys()) {
      assert.doesNotMatch(hintFor(id, index).text, /format|erase|delete|press OK/i)
    }
  }
  assert.match(hintFor('format', 2).text, /open the copies.*stop here/)
  assert.match(hintFor('format', 3).text, /camera on and the door closed/)
})
