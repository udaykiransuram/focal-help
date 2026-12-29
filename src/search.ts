import type { ToolSource } from '@tensorpass/aiconnect'
import { articles } from './articles.ts'
import { analyzeQuery, areaForGuide, areas } from './diagnosis.ts'

const common = new Set([
  'a an and are as at be been but by can could did do does find for from get got had has have how i if in into is it',
  'its just me my not of on or our please should so some that the their them then there these this to too was',
  'use what whats when where which why will with would you your focal camera cameras help want need problem issue s t',
].join(' ').split(' '))

function tokens(text: string) {
  const words = text.toLowerCase().replace(/wi[- ]fi/g, 'wifi').replace(/usb[- ]c/g, 'usb')
    .replace(/set up/g, 'setup').match(/[a-z0-9]+/g) ?? []
  return words.filter(word => !common.has(word)).map(word =>
    word.length > 3 ? word.replace(/s$/, '') : word)
}

const catalog = articles.map(article => ({
  article,
  title: new Set(tokens(article.title)),
  tags: new Set(tokens(article.keywords + ' ' + article.category)),
  body: new Set(tokens([article.summary, ...article.steps, article.note].join(' '))),
}))

export function search(text: string) {
  if (!text.trim() || /^(focal )?cameras?$/i.test(text.trim())) return [...articles]
  const query = analyzeQuery(text)
  if (!query) return []
  const terms = [...new Set(tokens(query.text))]
  if (!terms.length && !query.guide) return []
  // After a clear diagnosis, avoid incidental matches from other topics.
  const candidates = query.area && query.guide ? catalog.filter(({article}) =>
    areaForGuide(article.id) === query.area && !(query.guide === 'card' && article.id === 'format')
  ) : catalog
  const ranked = candidates.map(({article, title, tags, body}) => {
    let score = 0
    let hits = 0
    for (const term of terms) {
      let points = 0
      if (title.has(term)) points = 10
      else if (tags.has(term)) points = 7
      else if (body.has(term)) points = 2
      else if (term.length >= 3 && [...title, ...tags].some(word => word.startsWith(term))) points = 4
      if (points) hits++
      score += points
    }
    // A lone incidental word in a longer sentence is too weak to ground an answer.
    return {article, score: terms.length > 1 && score === 2 ? 0 : score * hits}
  }).filter(match => match.score > 0 || match.article.id === query.guide)
    .sort((a, b) => b.score - a.score)
  // Promote a clear symptom match even if the visitor used none of the exact guide keywords.
  const threshold = (ranked[0]?.score ?? 0) * 0.2
  const preferred = ranked.find(match => match.article.id === query.guide)
  const others = ranked.filter(match => match !== preferred && match.score >= threshold).map(match => match.article)
  return preferred ? [preferred.article, ...others] : others
}

export function troubleshootingArea(result: string) {
  try {
    const {area} = JSON.parse(result)
    return areas.find(item => item.id === area)
  } catch { return undefined }
}

export const guideTools: ToolSource = {
  async listTools() {
    return [{
      name: 'search_guides',
      description: 'Find the best Focal camera guides. Returns instructions, caveats, titles and IDs. Use short topic keywords.',
      inputSchema: {
        type: 'object',
        properties: { query: {type: 'string', description: 'Example: Bluetooth pairing'} },
        required: ['query'],
      },
      annotations: { readOnlyHint: true },
    }, {
      name: 'troubleshoot',
      description: 'Start a guided diagnosis. Shows the visitor clickable symptom choices for phone connection, photo quality, battery or storage problems.',
      inputSchema: {
        type: 'object',
        properties: {area: {type: 'string', enum: areas.map(item => item.id)}},
        required: ['area'],
      },
      annotations: { readOnlyHint: true },
    }]
  },
  async callTool(name, args) {
    if (name === 'troubleshoot') {
      const area = areas.find(item => item.id === args?.area)
      if (!area) return '[]'
      return JSON.stringify({area: area.id, question: area.question, choices: area.options.map(o => o.label)})
    }
    if (name !== 'search_guides' || typeof args?.query !== 'string' || !args.query.trim()) return '[]'
    return JSON.stringify(search(args.query).slice(0, 3).map(({id, title, summary, steps, note}) =>
      ({id, title, summary, steps, note})))
  },
}
