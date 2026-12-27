import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { HeardChange, SessionId, WorkPort } from '@omne-harness/session-contract'
import type { LandingWord, LineOfWork, WordTaken } from '@omne-harness/workspace-contract'
import { wordText } from './words.ts'

export type DispatchedAs = Readonly<{
  dispatcher: string
  callId: string | null
  failure: string | null
  endedAtMs: number | null
}>
export type WordSidePorts = Readonly<{
  lines: Pick<WorkPort, 'standing'>
  /** The latest dispatch of that work; null: nobody dispatched it. */
  dispatched(tenant: TenantId, line: LineOfWork): Promise<DispatchedAs | null | 'unavailable'>
  /** Asked just before a line is told of what is to be taken out by hand: false, if another was named by then. */
  mayTell(telling: string, line: LineOfWork): Promise<boolean>
  /** One input of the session for each request, whoever asks again; null: it cannot be told now. */
  say(
    at: Readonly<{ tenant: TenantId; session: SessionId }>,
    request: string,
    text: string,
    othersChanged?: readonly HeardChange[],
  ): Promise<string | null>
}>

/** The same as what is said, for whoever draws it: none of it is read out of the words. */
function heardOf(word: LandingWord): readonly HeardChange[] {
  const { telling: id, workspace, askedBy, what, landing } = word
  if (what === 'unfinished') return []
  const { source: instance, files, standing } = landing
  const isAsked = what === 'entangled' && standing.kind === 'entangled'
  const toward = isAsked ? standing.toward : what === 'redone' ? 'in' : 'out'
  return [
    {
      id,
      workspace,
      instance,
      by: askedBy === null ? { kind: 'person' } : { kind: 'agent', session: askedBy },
      name: null,
      files: files.first.map(path => ({ path, how: 'changed' as const, lines: null })),
      landing: {
        landing: landing.landing,
        name: landing.kind === 'own' ? landing.name : '',
        toward,
        is: isAsked ? 'asked' : 'done',
        count: files.count,
      },
    },
  ]
}

const NOBODY: WordTaken = { kind: 'nobody' }
const asSession = (line: LineOfWork) => line as string as SessionId

/** Tells the one session that is to hear of it: whoever dispatched the work, or else whoever did it. Null: not yet. */
export const createWordSide = (ports: WordSidePorts) => {
  async function whom(tenant: TenantId, word: LandingWord): Promise<LineOfWork | null | 'later'> {
    if (word.to !== null) return word.to
    const dispatched = await ports.dispatched(tenant, word.line)
    if (dispatched === 'unavailable') return 'later'
    if (word.what !== 'unfinished')
      return dispatched === null ? word.line : (dispatched.dispatcher as LineOfWork)
    // A dispatch that ended after it tells it with its own end, and a round that goes on with its own.
    if (dispatched === null || dispatched.endedAtMs === null) return null
    return dispatched.endedAtMs < word.sinceMs ? (dispatched.dispatcher as LineOfWork) : null
  }

  return async (word: LandingWord): Promise<WordTaken | null> => {
    const parsed = tenantCodec.parse(word.tenant)
    if (!parsed.ok) return NOBODY
    const tenant = parsed.value
    const line = await whom(tenant, word)
    if (line === 'later') return null
    if (line === null) return NOBODY
    if (line === word.askedBy) return { kind: 'told', line }
    const session = asSession(line)
    const at = await ports.lines.standing({ tenant, session })
    if (at.kind === 'none') return NOBODY
    if (at.kind !== 'work') return null
    if (at.stands === 'archived' || at.stands === 'frozen') return NOBODY
    if (!(await ports.mayTell(word.telling, line))) return NOBODY
    const said = await ports.say(
      { tenant, session },
      `word/${word.telling}`,
      wordText(word),
      heardOf(word),
    )
    return said === null ? null : { kind: 'told', line }
  }
}
