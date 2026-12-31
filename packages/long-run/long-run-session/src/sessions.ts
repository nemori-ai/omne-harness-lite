import { createHash } from 'node:crypto'
import type { LineKind, LineSessions } from '@omne-harness/long-run'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  inputSourceName,
  standingOf,
  type InputId,
  type InputSourceDeclaration,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { LineReads, Ordinary } from './ports.ts'

/** The sources by which a long run puts words into its line. The names are in the log. */
export const LONG_RUN_SOURCES = Object.freeze({
  ending: inputSourceName('long-run.ending'),
  due: inputSourceName('long-run.due'),
})
type Source = keyof typeof LONG_RUN_SOURCES
const LABELS: Readonly<Record<Source, string>> = {
  ending: 'Long run: not finished yet',
  due: 'Long run: a time came',
}

/** The declarations to register with Session: each accepts the system component of long runs and wakes the line. */
export function longRunInputSources(component: string): readonly InputSourceDeclaration[] {
  return (Object.keys(LONG_RUN_SOURCES) as Source[]).map(key => ({
    name: LONG_RUN_SOURCES[key],
    label: LABELS[key],
    accepts: { subject: 'system', component, screened: false },
    wake: 'always',
  }))
}

function reminder(about: Source, input: InputId, text: string): Ordinary {
  const id = createHash('sha256').update(`long-run-session/1:message/${input}`).digest('hex')
  const block = {
    kind: 'text',
    id: `blk_${id.slice(0, 32)}`,
    visibility: { toHuman: true, toModel: true },
    text,
  }
  return {
    kind: 'ordinary',
    input,
    message: {
      id: `msg_${id.slice(0, 40)}`,
      role: 'system_reminder',
      blocks: [block],
    } as unknown as Ordinary['message'],
    origin: {
      owner: '@omne-harness/long-run-session',
      record: input,
      revision: '1',
      digest: `sha256:${id}`,
    },
    source: LONG_RUN_SOURCES[about],
  }
}

function kindOf(work: WorkSnapshot): LineKind {
  if (work.lifecycle === 'archived') return 'archived'
  const { relation, attendance } = standingOf(work)
  if (relation.kind === 'child') return 'child'
  return attendance === 'unattended' ? 'unattended' : 'conversation'
}

/** How long words for the round in progress may take from their acceptance into it. */
const ARRIVES_IN_MS = 2_000
const LOOK_EVERY_MS = 20
/** Whether an accepted input is still on its way into the round in progress: that round could end without it. */
const onItsWay = (work: WorkSnapshot, input: InputId): boolean =>
  work.run.kind === 'active' &&
  work.pending.includes(input) &&
  !work.handed.includes(input) &&
  !work.run.initial.includes(input)

export function createLineSessions(
  reads: LineReads,
  wait: (ms: number) => Promise<void>,
): LineSessions {
  type At = Parameters<LineReads['work']['standing']>[0]
  const stand = (at: At) => reads.work.standing(at).catch(() => ({ kind: 'unavailable' }) as const)

  async function arrived(at: At, input: InputId): Promise<boolean> {
    for (let waited = 0; ; waited += LOOK_EVERY_MS) {
      const now = await stand(at)
      if (now.kind !== 'work') return now.kind === 'none'
      if (!onItsWay(now.work, input)) return true
      if (waited >= ARRIVES_IN_MS) return false
      await wait(LOOK_EVERY_MS)
    }
  }

  return {
    async kind(tenant, session) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return { kind: 'read', value: 'none' }
      const now = await stand({ tenant: legal.value, session: session as SessionId })
      if (now.kind === 'unavailable') return now
      return { kind: 'read', value: now.kind === 'none' ? 'none' : kindOf(now.work) }
    },
    async tell(tenant, { session, request, text, about }) {
      const legal = tenantCodec.parse(tenant)
      if (!legal.ok) return 'refused'
      const at = { tenant: legal.value, session: session as SessionId }
      const source = LONG_RUN_SOURCES[about]
      const input = (id: InputId) => reminder(about, id, text)
      const sent = await reads.work.send({ ...at, source, request, input })
      if (sent.kind !== 'arrived') return sent.kind === 'refused' ? 'refused' : 'unknown'
      return about === 'due' || (await arrived(at, sent.input)) ? 'sent' : 'unknown'
    },
  }
}
