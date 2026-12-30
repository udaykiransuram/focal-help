import { test } from 'node:test'
import assert from 'node:assert/strict'
import { articles } from '../src/articles.ts'
import { areas, areaForGuide, matchArea, alternativeFor, analyzeQuery } from '../src/diagnosis.ts'

test('the connection question separates first pairing, reconnection and file transfer', () => {
  const phone = areas.find(area => area.id === matchArea('My camera won’t connect'))
  assert.deepEqual(phone.options, [
    {label: 'I’ve never paired my camera', guide: 'pair'},
    {label: 'It used to connect', guide: 'reconnect'},
    {label: 'It connects but photos won’t transfer', guide: 'transfer'},
  ])
})

test('every choice has one area, a real guide and a cited extra check', () => {
  const guides = new Set(articles.map(a => a.id))
  const seen = new Set()
  for (const {id, title, question, options} of areas) {
    assert.equal(matchArea(title), id)
    assert.ok(question.endsWith('?'))
    assert.ok(options.length >= 2)
    for (const {label, guide} of options) {
      assert.ok(!seen.has(guide), guide)
      seen.add(guide)
      assert.ok(guides.has(guide), guide)
      assert.equal(areaForGuide(guide), id)
      assert.equal(matchArea(label), id, label)
      const check = alternativeFor(guide)
      assert.ok(guides.has(check.guide), guide)
      assert.ok(check.text.trim().length > 0, guide)
    }
  }
  assert.equal(seen.size, 9)
  for (const id of ['unknown', 'film-recipe', 'constructor', '']) {
    assert.equal(areaForGuide(id), undefined)
    assert.equal(alternativeFor(id), undefined)
  }
})

test('natural questions lead to symptom choices rather than assuming a diagnosis', () => {
  const queries = {
    connection: [
      "My app can't find the camera", 'Phone stopped syncing', 'How to turn on Bluetooth?',
      'I’m paired but pictures aren’t downloading', 'Wi‑Fi not working', 'Pairing failed',
      'Camera not showing up', 'It stopped appearing in the app', 'How do I transfer files?',
      'Pics won’t sync', 'Camera won’t conect to my phone', 'My phone lost its bluetooh connection',
    ],
    image: [
      'Blurry pictures', 'My images are dark', 'out-of-focus', 'Autofocus keeps missing',
      'My photos are not sharp', 'Overexposed shots',
      'Blury pics', 'Washed out colors', 'I can’t get auto focus to work',
    ],
    battery: [
      'Camera will not charge', 'My camera won’t turn on', 'USB-C', 'Battery drains too quickly',
      'My camera is not turning on', 'What if the charging lamp blinks?',
      'My camera dies so fast', 'I see a blinking amber light', 'Batery is dead', 'Camera is unresponsive',
    ],
    storage: [
      'SD card error', 'Write-protected', 'Card is full', 'Formatting a memory card',
      'Camera cannot read my SDXC card', 'How do I unlock the SD card?',
      'Is a 128GB card compatible?', 'Card not recognised', 'SDcard error',
    ],
  }
  for (const [area, examples] of Object.entries(queries)) {
    for (const text of examples) assert.equal(matchArea(text), area, text)
  }
})

test('unrelated queries do not divert visitors into troubleshooting', () => {
  for (const text of [
    '', '   ', 'camera', 'Hi', 'Which RAW settings?', 'Film recipes', 'Remote shutter',
    'How do I repair the lens?', 'Buy a gift card', 'Credit card error', 'Transfer money',
    'Phone number for support?', 'What is the warranty?', 'Cardigan', 'Bluetoothish',
    'Card', 'I have a card', 'Can I use my credit card?', 'I need a refund for my battery',
    'Where is my SIM card?', 'How do I install the Focal app?', 'I cannot connect my printer',
  ]) assert.equal(matchArea(text), undefined, text)
})

test('memory card paths preserve backup and data recovery warnings', () => {
  const storage = areas.find(area => area.id === 'storage')
  assert.match(storage.options.find(option => option.guide === 'format').label, /backed up/)
  assert.match(articles.find(article => article.id === 'format').summary, /permanently erases/)
  assert.equal(alternativeFor('card').guide, 'card')
  for (const id of ['card', 'format']) {
    assert.match(alternativeFor(id).text, /stop using/i)
    assert.match(alternativeFor(id).text, /recover/i)
  }
})

test('card faults and format prompts stay separate from an intentional format request', () => {
  for (const text of [
    'My card is unreadable', 'Corrupted card', 'Camera asks to format a memory card',
    'SD card format error', 'Format failed on my SD card', 'The card needs to be formatted',
    'Recovery after formatting my card', 'Can I format the card without losing my photos?',
  ]) {
    assert.equal(matchArea(text), 'storage', text)
    assert.equal(analyzeQuery(text)?.guide, 'card', text)
  }
  for (const text of [
    'How do I format my SD card?', 'Format a card I’ve already backed up',
    'How do I erase my SD card?', 'Formatting a new memory card',
  ]) assert.equal(analyzeQuery(text)?.guide, 'format', text)
})
