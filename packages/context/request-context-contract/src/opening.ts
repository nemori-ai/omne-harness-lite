import { judgeContentBlock, type ContentBlock } from '@omne-harness/content-block'
import { estimateLiveTokens, type LiveLimits } from '@omne-harness/model-contract'
import type { Message, MessagePart, RecordEntryRef } from '@omne-harness/message'
import type { Adoption, EpochId } from './refs.js'
import type { RepresentationPolicyPort } from './ports.js'
import { chooseRepresentations, type NativeCapability } from './representation.js'
import type { Coverage, HistoryUpper, ProjectedMessage } from './values.js'

export const OPENING_PLACEHOLDERS = Object.freeze({
  image: '[image]',
  voice: '[voice]',
  file: '[file]',
} as const)

/** A live model hears the history as words: the opening takes the text of each block, never its medium. */
const WORDS_ONLY: NativeCapability = Object.freeze({ input: Object.freeze(['text'] as const) })

export type OpeningRole = 'developer' | 'user' | 'assistant'
export type OpeningTurn = Readonly<{ role: OpeningRole; text: string; from: RecordEntryRef }>
export type OpeningUnused = 'unavailable' | 'failed' | 'still-over-limit'
export type OpeningCoverage = Readonly<{
  recipient: Readonly<{ route: string; profile: Adoption }>
  history: Readonly<{
    epoch: EpochId
    upper: HistoryUpper
    read: number
    delivered: number
    tokens: number
  }>
  measurement: 'estimate'
  compaction: 'not-needed' | Readonly<{ unused: OpeningUnused }>
  instructions: Readonly<{ tokens: number; cut: number }>
  placeholders: number
  prompt: Readonly<{ sections: Coverage['prompt']['sections']; digest: string }>
}>
export type OpeningView = Readonly<{
  instructions: string
  history: readonly OpeningTurn[]
  coverage: OpeningCoverage
}>
export type OpeningDerivation = Readonly<{ kind: 'fits' | 'over'; view: OpeningView }>

export type OpeningRequest = Readonly<{
  recipient: Readonly<{ route: string; profile: Adoption; limits: LiveLimits }>
  instructions: Readonly<{ own: string; joint: string }>
}>

export type OpeningMaterial = Readonly<{
  request: OpeningRequest
  history: Readonly<{ epoch: EpochId; upper: HistoryUpper; messages: readonly ProjectedMessage[] }>
  prompt: Readonly<{
    blocks: readonly ContentBlock[]
    sections: Coverage['prompt']['sections']
    digest: string
  }>
  policy: RepresentationPolicyPort
}>

const ROLES: Readonly<Partial<Record<Message['role'], OpeningRole>>> = {
  user: 'user',
  assistant: 'assistant',
  system_reminder: 'developer',
  compaction: 'developer',
}

type Said = Readonly<{ text: string; placeholders: number }>

/** The words of one block: its own or its chosen text; a placeholder when it has none. Null: no words of a person or a model. */
function wordsOf(
  message: Message,
  part: MessagePart,
  policy: RepresentationPolicyPort,
): Said | null {
  const judged = judgeContentBlock(part)
  if ('rejected' in judged || judged.ok.kind === 'thinking') return null
  const block = judged.ok
  if (block.kind === 'text') return { text: block.text, placeholders: 0 }
  const alone = { ...message, blocks: [block] } as Message
  const chosen = chooseRepresentations({ messages: [alone], capability: WORDS_ONLY, policy })
  const [taken] = chosen.kind === 'chosen' ? (chosen.messages[0]?.blocks ?? []) : []
  return taken !== undefined && 'kind' in taken && taken.kind === 'text'
    ? { text: taken.text, placeholders: 0 }
    : { text: OPENING_PLACEHOLDERS[block.kind], placeholders: 1 }
}

/** The turns of a history: tool calls and results are left out, and so is a message left with no words. */
export function openingTurns(
  messages: readonly ProjectedMessage[],
  policy: RepresentationPolicyPort,
): Readonly<{ turns: readonly OpeningTurn[]; placeholders: number }> {
  const turns: OpeningTurn[] = []
  let placeholders = 0
  for (const { message, entry } of messages) {
    const role = ROLES[message.role]
    if (role === undefined) continue
    const said = message.blocks.flatMap(part => {
      const words = wordsOf(message, part, policy)
      return words === null ? [] : [words]
    })
    if (said.length === 0) continue
    placeholders += said.reduce((sum, each) => sum + each.placeholders, 0)
    turns.push({ role, text: said.map(each => each.text).join('\n\n'), from: entry })
  }
  return { turns, placeholders }
}

export function openingTokens(turns: readonly Pick<OpeningTurn, 'text'>[]): number {
  return turns.reduce((sum, turn) => sum + estimateLiveTokens(turn.text), 0)
}

const joined = (system: string, { own, joint }: OpeningRequest['instructions']) =>
  system === '' ? own : `${system}${joint}${own}`

/** The system prompt as the opening gives it: cut from its end until it fits beside the node's own words. */
export function openingInstructions(
  system: string,
  request: OpeningRequest,
): Readonly<{ text: string; tokens: number; cut: number }> {
  const limit = Number(request.recipient.limits.instructionsTokens)
  const fits = (text: string) => estimateLiveTokens(joined(text, request.instructions)) <= limit
  const points = [...system]
  let low = 0
  let high = points.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (fits(points.slice(0, middle).join(''))) low = middle
    else high = middle - 1
  }
  const text = points.slice(0, low).join('')
  const tokens = estimateLiveTokens(joined(text, request.instructions))
  return { text, tokens, cut: points.length - low }
}

const systemText = (blocks: readonly ContentBlock[]) =>
  blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('\n\n')

/** The opening of a live call: the layers of a request whose recipient is that live model, and whether its history fits. */
export function openingOf(material: OpeningMaterial): OpeningDerivation {
  const { request, history, prompt } = material
  const { limits } = request.recipient
  const instructions = openingInstructions(systemText(prompt.blocks), request)
  const { turns, placeholders } = openingTurns(history.messages, material.policy)
  const tokens = openingTokens(turns)
  const fits =
    turns.length <= Number(limits.historyMessages) && tokens <= Number(limits.historyTokens)
  return {
    kind: fits ? 'fits' : 'over',
    view: {
      instructions: instructions.text,
      history: turns,
      coverage: {
        recipient: { route: request.recipient.route, profile: request.recipient.profile },
        history: {
          epoch: history.epoch,
          upper: history.upper,
          read: turns.length,
          delivered: turns.length,
          tokens,
        },
        measurement: 'estimate',
        compaction: 'not-needed',
        instructions: { tokens: instructions.tokens, cut: instructions.cut },
        placeholders,
        prompt: { sections: prompt.sections, digest: prompt.digest },
      },
    },
  }
}

/** The view with no history: what an opening is when its history did not fit and no compaction made it fit. */
export function openingWithout(view: OpeningView, unused: OpeningUnused): OpeningView {
  const { coverage } = view
  return {
    ...view,
    history: [],
    coverage: {
      ...coverage,
      history: { ...coverage.history, delivered: 0, tokens: 0 },
      compaction: { unused },
    },
  }
}
