import { test } from 'node:test'
import assert from 'node:assert/strict'
import { search, guideTools } from '../src/search.ts'
import { articles } from '../src/articles.ts'

test('suggestions and natural questions rank their guide first', () => {
  for (const [term, id] of Object.entries({
    'pairing': 'pair', 'film recipes': 'film-recipe', 'format an sd card': 'format',
    'why are my photos blurry?': 'focus', 'USB-C charging': 'charge',
    'how do I pair my camera with my phone?': 'pair', 'remote shutter': 'remote',
    'transfer photos to my phone': 'transfer', 'battery life': 'power',
  })) assert.equal(search(term)[0]?.id, id, term)
  assert.deepEqual(search('unrelatedxyz'), [])
  assert.deepEqual(search('SD cards').slice(0, 2).map(a => a.id), ['format', 'card'])
  assert.equal(search('connectivity').length, 3)
})

test('every guide and related link resolves', () => {
  const ids = new Set(articles.map(a => a.id))
  assert.equal(ids.size, articles.length)
  for (const article of articles) {
    assert.equal(search(article.title)[0].id, article.id)
    for (const id of article.related) assert.ok(ids.has(id))
  }
})

test('search and the AI tool rank the same guide for symptoms, synonyms and misspellings', async () => {
  const examples = {
    pair: ['How do I connect my camera for the first time?', 'Bluetooth paring'],
    reconnect: [
      'My camera won’t connect to my phone', 'My camera will not connect', 'Camera keeps disconnecting',
      'My camra won’t conect', 'It was paired before but it stopped', 'My Focal app can’t see the camera',
    ],
    transfer: [
      'I’m paired but my photos won’t transfer', 'How do I import files?', 'Download pics to my Android',
      'Photos aren’t transferring', 'Phone stopped syncing', 'Tranfer photos to my phone',
    ],
    charge: ['Won’t charge', 'Camera will not turn on', 'Blinking amber light', 'USB‑C not working', 'Batery not chargng'],
    power: ['My battery drains quickly', 'Camera dies so fast', 'How do I make my battery last longer?'],
    focus: ['Blury pictures', 'The camera won’t focus', 'My shots are fuzzy', 'How do I fix camera shake?'],
    exposure: ['Over exposed pictures', 'My photos are washed out', 'My photos look too dark'],
    card: ['128 GB card compatible?', 'SD card not detected', 'I can’t write to my SD card', 'Card is locked'],
    format: ['How do I format my SD card?', 'Formating a memory card'],
  }
  for (const [id, queries] of Object.entries(examples)) {
    for (const query of queries) {
      const results = search(query)
      assert.equal(results[0]?.id, id, query)
      assert.equal(new Set(results).size, results.length, query)
      const toolResults = JSON.parse(await guideTools.callTool('search_guides', {query}))
      assert.deepEqual(toolResults.map(a => a.id), results.slice(0, 3).map(a => a.id), query)
    }
  }
})

test('unrelated requests return no guides to either the user or AI Connect', async () => {
  for (const query of [
    'Can I use my credit card?', 'I bought my camera yesterday. How do I get a refund?',
    'Is my battery under warranty?', 'How do I reset my password?', 'Find my account',
    'I cannot sign in', 'What is the return policy?', 'Can I transfer money from my phone?',
    'Connect Bluetooth headphones', 'Can I use my camera in the rain?', 'Where can I find my serial number?',
  ]) {
    assert.deepEqual(search(query), [], query)
    assert.equal(await guideTools.callTool('search_guides', {query}), '[]', query)
  }
})

test('AI Connect gets the same ranked instructions as search, including precautions', async () => {
  const [tool] = await guideTools.listTools()
  const result = JSON.parse(await guideTools.callTool(tool.name, {query: 'format SD card'}))
  assert.equal(result[0].id, 'format')
  assert.match(result[0].summary, /permanently erases/)
  assert.deepEqual(result[0].steps, search('format SD card')[0].steps)
  assert.ok(result.length <= 3)
  assert.equal(await guideTools.callTool(tool.name, {query: ''}), '[]')
})

test('clear symptom searches stay on topic and do not send card errors to an erase guide', async () => {
  for (const [query, guide] of [
    ['I am unable to connect to my phone', 'reconnect'], ['cannot transfer', 'transfer'],
    ['no internet when joining camera Wi-Fi', 'transfer'], ['formating', 'format'],
  ]) assert.equal(search(query)[0].id, guide)
  for (const query of ['SD card error', 'My card is locked', 'Cannot read memory card', 'Fix my SD card without formatting']) {
    const results = JSON.parse(await guideTools.callTool('search_guides', {query}))
    assert.deepEqual(results.map(r => r.id), ['card'], query)
  }
})

test('search and AI Connect keep destructive instructions out of card failure results', async () => {
  for (const query of [
    'SD card format error', 'Format failed on my SD card', 'Card is unreadable',
    'My SD card contains pictures and asks me to format', 'My camera says I need to format my card',
    'SD card shows a formatting warning', 'Recover photos from a corrupted card',
    'My camera prompts me to erase the card', 'I haven’t backed up my SD card and it says format',
    'My camera asked me to format my card', 'My card needs formatting', 'Format required on my card',
    'Format error', 'Formatting has failed', 'Unrecognized card', 'I accidentally formatted my SD card',
    'Lost photos after a format', 'I lost all my photos', 'My photos are gone',
    'How do I restore photos from my card?', 'Recover deleted pictures', 'Recover files after a transfer',
  ]) {
    assert.deepEqual(search(query).map(a => a.id), ['card'], query)
    const results = JSON.parse(await guideTools.callTool('search_guides', {query}))
    assert.deepEqual(results.map(a => a.id), ['card'], query)
    assert.match(results[0].summary, /stop using the card/i)
  }
})
