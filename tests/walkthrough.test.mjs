import { test } from 'node:test'
import assert from 'node:assert/strict'
import { articles } from '../src/articles.ts'
import { areas, alternativeFor } from '../src/diagnosis.ts'
import { toolsForStep } from '../src/stepTool.ts'
import { chatResults } from '../src/chatResults.ts'
import { guideTools, troubleshootingArea } from '../src/search.ts'
import {
  begin, extraCheck, guideFor, restoreProgress, stepNames, stepQuestion, supportSummary, transition,
} from '../src/walkthrough.ts'

const options = areas.flatMap(area => area.options)
const resume = state => restoreProgress(JSON.stringify(state))
const run = (guide, ...actions) => actions.reduce(transition, begin(guide))

test('all nine paths resume at the correct step, reach an outcome and can be revisited', async () => {
  assert.deepEqual(Object.keys(stepNames).sort(), options.map(o => o.guide).sort())
  for (const {guide} of options) {
    const article = guideFor(guide)
    assert.equal(article, articles.find(a => a.id === guide))
    assert.equal(stepNames[guide].length, article.steps.length, guide)
    let current = begin(guide)
    if (guide === 'format') current = transition(current, 'confirmed')
    for (const [done, step] of article.steps.entries()) {
      assert.deepEqual(current, {guide, phase: 'step', done, extra: false})
      assert.deepEqual(resume(current), current)
      assert.ok(stepNames[guide][done].trim())
      const question = stepQuestion(article, current)
      assert.ok(question.includes(article.title))
      assert.ok(question.includes('step ' + (done + 1)))
      const [detail] = JSON.parse(await toolsForStep(current).callTool('current_step', {}))
      assert.equal(detail.step, done + 1)
      assert.equal(detail.instruction, step)
      assert.equal(detail.summary, article.summary)
      const next = transition(current, 'next')
      assert.deepEqual(transition(next, 'back'), current)
      current = next
    }
    assert.deepEqual(current, {guide, phase: 'check', done: article.steps.length, extra: false})
    assert.deepEqual(resume(current), current)
    const resolved = transition(current, 'yes')
    assert.deepEqual(resolved, {...current, phase: 'resolved'})
    assert.deepEqual(transition(resume(resolved), 'back'), current)
    const extra = transition(current, 'no')
    assert.deepEqual(extra, {...current, phase: 'extra'})
    assert.deepEqual(transition(resume(extra), 'back'), current)
    const [details] = JSON.parse(await toolsForStep(extra).callTool('current_step', {}))
    assert.equal(details.step, null)
    assert.equal(details.hint, alternativeFor(guide).text)
    assert.match(stepQuestion(article, extra), /finished/)
    for (const [answer, phase] of [['no', 'unresolved'], ['yes', 'resolved']]) {
      const end = transition(extra, answer)
      assert.deepEqual(end, {...extra, phase, extra: true})
      assert.deepEqual(transition(resume(end), 'back'), extra)
    }
  }
})

test('formatting requires backup confirmation before step one, including after going back', () => {
  const backup = begin('format')
  assert.deepEqual(backup, {guide: 'format', phase: 'backup', done: 0, extra: false})
  for (const action of ['back', 'next', 'stuck', 'yes', 'no']) {
    assert.deepEqual(transition(resume(backup), action), backup)
  }
  const first = transition(backup, 'confirmed')
  assert.deepEqual(first, {...backup, phase: 'step'})
  assert.deepEqual(transition(first, 'back'), backup)
  assert.deepEqual(transition(begin('pair'), 'back'), begin('pair'))
})

test('getting stuck preserves completed steps and returns to the same instruction', () => {
  const second = run('pair', 'next')
  const extra = transition(second, 'stuck')
  assert.deepEqual(extra, {guide: 'pair', phase: 'extra', done: 1, extra: false})
  assert.deepEqual(transition(resume(extra), 'back'), second)
  for (const action of ['yes', 'no']) {
    const outcome = transition(extra, action)
    assert.deepEqual(resume(outcome), outcome)
    assert.deepEqual(transition(outcome, 'back'), extra)
    assert.deepEqual(transition(outcome, 'next'), outcome)
  }
})

test('invalid stored sessions cannot create unreachable steps, outcomes or backup prompts', () => {
  for (const raw of [null, '', '{', 'null', '[]', '{}']) assert.equal(restoreProgress(raw), null)
  assert.deepEqual(resume({...begin('pair'), notes: 'private'}), begin('pair'))
  const count = guideFor('pair').steps.length
  for (const invalid of [
    {guide: 'film-recipe'}, {guide: 'invalid'}, {guide: null}, {done: -1}, {done: 0.5}, {done: '2'},
    {done: count + 1}, {done: count}, {extra: null}, {extra: true}, {phase: 'other'},
    {phase: 'check', done: count - 1}, {phase: 'check', done: count, extra: true},
    {phase: 'extra', extra: true}, {phase: 'unresolved'}, {phase: 'resolved', done: 1},
    {phase: 'backup'}, {guide: 'format', phase: 'backup', done: 1},
    {guide: 'format', phase: 'backup', extra: true},
  ]) {
    assert.equal(resume({...begin('pair'), ...invalid}), null, JSON.stringify(invalid))
  }
  const state = begin('unknown')
  assert.equal(guideFor(state.guide), undefined)
  assert.deepEqual(transition(state, 'next'), state)
  assert.equal(supportSummary(state, 'https://example.com'), '')
})

test('an unresolved summary cites the alternative, marks where progress stopped and omits private content', () => {
  const state = run('pair', 'next', 'stuck', 'no')
  const article = guideFor('pair')
  const summary = supportSummary({...state, chat: 'PRIVATE'}, 'https://example.com/PRIVATE?code=PRIVATE#PRIVATE')
  assert.ok(summary.includes(options.find(o => o.guide === 'pair').label))
  assert.match(summary, /Outcome — Still needs help/)
  assert.match(summary, /Steps completed — 1 of 4/)
  assert.ok(summary.includes('1. ' + article.steps[0]))
  assert.ok(summary.includes('Stopped at step 2\n' + article.steps[1]))
  assert.ok(!summary.includes(article.steps[2]))
  assert.ok(summary.includes(extraCheck(state).text))
  assert.ok(summary.includes('https://example.com/#guide/pair'))
  assert.ok(summary.includes('https://example.com/#guide/' + extraCheck(state).guide))
  assert.match(summary, /No support request has been sent/)
  assert.doesNotMatch(summary, /PRIVATE/)
})

test('a resolved summary includes only the checks the visitor actually completed', () => {
  const article = guideFor('charge')
  const state = run('charge', ...article.steps.map(() => 'next'), 'yes')
  const summary = supportSummary(state, 'https://example.com')
  assert.match(summary, /Outcome — Resolved/)
  assert.match(summary, /Steps completed — 3 of 3/)
  for (const text of article.steps) assert.ok(summary.includes(text))
  assert.doesNotMatch(summary, /Additional check|Stopped at step|Still needs help/)
})

test('AI Connect advertises read-only choices and maps each response to its local area', async () => {
  const tool = (await guideTools.listTools()).find(t => t.name === 'troubleshoot')
  assert.equal(tool.annotations.readOnlyHint, true)
  assert.deepEqual(tool.inputSchema.required, ['area'])
  assert.deepEqual(tool.inputSchema.properties.area.enum, areas.map(area => area.id))
  for (const area of areas) {
    const result = await guideTools.callTool(tool.name, {area: area.id})
    assert.deepEqual(JSON.parse(result), {
      area: area.id, question: area.question, choices: area.options.map(o => o.label),
    })
    assert.equal(troubleshootingArea(result), area)
  }
})

test('malformed tool results and unsupported areas cannot create new troubleshooting choices', async () => {
  for (const args of [undefined, null, {}, 42, 'connection']) {
    assert.equal(await guideTools.callTool('troubleshoot', args), '[]')
    assert.equal(await guideTools.callTool('search_guides', args), '[]')
  }
  for (const area of [undefined, null, 'unknown', 'pair', 'Connection', 'constructor', ['battery'], 0]) {
    assert.equal(await guideTools.callTool('troubleshoot', {area}), '[]')
    assert.equal(troubleshootingArea(JSON.stringify({area})), undefined)
  }
  for (const result of ['', 'bad json', 'null', '[]', '{}']) assert.equal(troubleshootingArea(result), undefined)
  assert.equal(await guideTools.callTool('not_a_tool', {area: 'image'}), '[]')
  const altered = JSON.stringify({area: 'image', choices: ['Erase the card']})
  assert.equal(troubleshootingArea(altered), areas.find(area => area.id === 'image'))
})

test('a fix at any step records only completed instructions and Back returns to the same step', () => {
  for (const {guide} of options) {
    const article = guideFor(guide)
    let state = begin(guide)
    if (guide === 'format') {
      const first = transition(state, 'confirmed')
      assert.deepEqual(transition(first, 'yes'), first)
      continue
    }
    for (const [i, text] of article.steps.entries()) {
      const fixed = transition(state, 'yes')
      assert.equal(fixed.phase, 'resolved')
      assert.equal(fixed.done, i + 1)
      assert.deepEqual(transition(resume(fixed), 'back'), state)
      const summary = supportSummary(fixed, 'https://example.org/?code=test')
      assert.ok(summary.includes(text))
      assert.doesNotMatch(summary, /Stopped at step|code=test/)
      for (const future of article.steps.slice(i + 1)) assert.ok(!summary.includes(future))
      assert.equal(resume({...state, atStep: true}), null)
      state = transition(state, 'next')
    }
  }
})

test('the AI and downloadable report get the same hint the visitor saw, for the exact step', async () => {
  for (const {guide} of options) {
    const article = guideFor(guide)
    let state = begin(guide)
    if (guide === 'format') state = transition(state, 'confirmed')
    for (const instruction of article.steps) {
      const help = transition(state, 'stuck')
      const detail = extraCheck(help)
      const question = stepQuestion(article, help)
      assert.match(question, /extra check/)
      const result = await toolsForStep(help).callTool('current_step', {})
      const [returned] = JSON.parse(result)
      assert.equal(returned.instruction, instruction)
      assert.equal(returned.hint, detail.text)
      const {guides} = chatResults({tools: [{call: {name: 'current_step'}, result}]})
      assert.ok(guides.some(a => a.id === detail.guide))
      const outcome = transition(help, 'no')
      assert.ok(supportSummary(outcome, 'https://example.org/').includes(detail.text))
      state = transition(state, 'next')
    }
  }
})

test('only explicit step help grants the extra tool and callers cannot choose a different instruction', async () => {
  for (const p of [undefined, begin('format'), begin('unknown'), {...begin('power'), done: 5}, run('pair','yes')]) {
    assert.equal(toolsForStep(p), guideTools)
  }
  const p = {...begin('pair'), privateNotes: 'PRIVATE'}
  const tools = toolsForStep(p)
  assert.equal((await tools.listTools()).find(t => t.name === 'current_step').annotations.readOnlyHint, true)
  for (const args of [null, 'pair', [], {guide:'format'}, {step:2}]) {
    assert.equal(await tools.callTool('current_step', args), '[]')
  }
  const result = await tools.callTool('current_step', {})
  assert.doesNotMatch(result, /PRIVATE/)
  assert.ok(!result.includes(guideFor('pair').steps[1]))
  assert.equal(await tools.callTool('search_guides', {query:'pair'}), await guideTools.callTool('search_guides', {query:'pair'}))
})
