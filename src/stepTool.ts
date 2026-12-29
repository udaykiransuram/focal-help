import type { ToolSource } from '@tensorpass/aiconnect'
import { articles } from './articles.ts'
import { guideTools } from './search.ts'
import { extraCheck, guideFor, stepNames, type Progress } from './walkthrough.ts'

// A step-specific question grants read-only access to exactly that instruction and hint.
// The model supplies no state, arbitrary guide IDs or step numbers.
export function toolsForStep(progress?: Progress): ToolSource {
  if (!progress || (progress.phase !== 'step' && progress.phase !== 'extra')) return guideTools
  const article = guideFor(progress.guide)
  const index = progress.done
  if (!article || !Number.isInteger(index) || index < 0 || index > article.steps.length) return guideTools
  const finished = index === article.steps.length
  if (finished && progress.phase !== 'extra') return guideTools
  const hint = extraCheck(progress)!
  const citation = articles.find(a => a.id === hint.guide)!
  const rows = [{
    id: article.id, title: article.title, summary: article.summary, total: article.steps.length,
    step: finished ? null : index + 1, heading: finished ? 'All steps completed' : stepNames[article.id][index],
    instruction: article.steps[index], hint: hint.text, hintSource: citation.id,
  }]
  const result = JSON.stringify(citation.id === article.id ? rows :
    [...rows, {id: citation.id, title: citation.title, summary: citation.summary}])
  return {
    async listTools(options) {
      return [...await guideTools.listTools(options), {
        name: 'current_step',
        description: 'Read the Focal walkthrough step the visitor asked about, its hint and source. Use for this step and follow-ups.',
        inputSchema: {type: 'object', properties: {}, additionalProperties: false},
        annotations: {readOnlyHint: true},
      }]
    },
    async callTool(name, args, options) {
      if (name !== 'current_step') return guideTools.callTool(name, args, options)
      return args && typeof args === 'object' && !Array.isArray(args) && !Object.keys(args).length ? result : '[]'
    },
  }
}
