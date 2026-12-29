import type { ChatTurn } from '@tensorpass/aiconnect-react'
import { articles, type Article } from './articles.ts'
import { areas } from './diagnosis.ts'
import { troubleshootingArea } from './search.ts'

const catalog = new Map(articles.map(article => [article.id, article]))

// A reply can use both tools, repeat a lookup or restore results from an earlier visit.
// Use local titles, choices and routes even if a saved result contains stale display text.
export function chatResults(turn: Pick<ChatTurn, 'tools' | 'blocked'>) {
  const topics = new Set<typeof areas[number]>()
  const guides = new Set<Article>()
  if (!turn.blocked) {
    for (const {call, result, visible} of turn.tools) {
      if (!result || visible === false) continue
      if (call.name === 'troubleshoot') {
        const topic = troubleshootingArea(result)
        if (topic) topics.add(topic)
      } else if (call.name === 'search_guides' || call.name === 'current_step') {
        let rows: unknown
        try {
          rows = JSON.parse(result)
        } catch {
          // A stopped or failed lookup can return plain text. Keep the other calls.
          continue
        }
        if (!Array.isArray(rows)) continue
        for (const row of rows) {
          const guide = catalog.get(row?.id)
          if (guide) guides.add(guide)
        }
      }
    }
  }
  return {topics: [...topics], guides: [...guides]}
}
