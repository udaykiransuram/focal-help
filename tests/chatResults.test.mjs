import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chatResults } from '../src/chatResults.ts'
import { guideTools } from '../src/search.ts'

const activity = (name, result) => ({call: {name}, result})

test('a mixed answer keeps all distinct diagnosis choices and guides in call order', async () => {
  const connect = activity('troubleshoot', await guideTools.callTool('troubleshoot', {area: 'connection'}))
  const image = activity('troubleshoot', await guideTools.callTool('troubleshoot', {area: 'image'}))
  const pair = activity('search_guides', await guideTools.callTool('search_guides', {query: 'pairing'}))
  const {topics, guides} = chatResults({tools: [pair, connect, pair, image, connect]})
  assert.deepEqual(topics.map(topic => topic.id), ['connection', 'image'])
  assert.deepEqual(topics[0].options.map(option => option.guide), ['pair', 'reconnect', 'transfer'])
  assert.deepEqual(guides.map(guide => guide.id), JSON.parse(pair.result).map(guide => guide.id))
})

test('restored calls only render local guide IDs, titles and symptom choices', () => {
  const tools = [
    activity('search_guides', 'Tool stopped'),
    activity('troubleshoot', 'null'),
    activity('search_guides', JSON.stringify([null, {id: 'unknown'}, {id: 'focus', title: 'Old title'}])),
    activity('troubleshoot', JSON.stringify({area: 'image', choices: ['Old choice']})),
    activity('search_guides', null),
    activity('another_tool', '[{"id":"pair"}]'),
  ]
  const {topics, guides} = chatResults({tools})
  assert.deepEqual(guides.map(guide => guide.title), ['Fix blurry or out-of-focus photos'])
  assert.deepEqual(topics[0].options.map(option => option.guide), ['focus', 'exposure'])
})

test('hidden calls and blocked answers do not expose source or symptom cards', () => {
  const result = activity('search_guides', '[{"id":"pair"}]')
  const diagnosis = activity('troubleshoot', '{"area":"battery"}')
  const tools = [result, diagnosis]
  const empty = {topics: [], guides: []}
  assert.deepEqual(chatResults({tools, blocked: 'answer'}), empty)
  assert.deepEqual(chatResults({tools: tools.map(tool => ({...tool, visible: false}))}), empty)
})
