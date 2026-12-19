import { tenantCodec } from '@omne-harness/legal-identity'
import type { AskAnswer } from '@omne-harness/sqlite-provider'
import { isRecord, type CallerPorts } from './port-crossing.ts'

type Asked = Parameters<CallerPorts['where']>[0]
type Placed = Awaited<ReturnType<CallerPorts['where']>>

/** The question that tells whether a slot took a call, and how its answer is read. */
export type Probe = Readonly<{
  op: string
  input: Readonly<Record<string, unknown>>
  took(answer: unknown): boolean | undefined
}>

export type Locating = Readonly<{
  self: string
  topic: string
  /** The other slots a call may have been placed on. */
  others(): readonly string[]
  ask(owner: string, topic: string, asking: unknown): Promise<AskAnswer>
  probe(asked: Asked): Probe
  /** Names the call of an operation, so that one that cannot be asked for goes where the call was found. */
  callOf?(asked: Asked): string | undefined
  remembered?: number
}>

/** Reads the answer to a probe: the slot took the call unless its answer is of the kind that says it never did. */
export const tookUnless =
  (never: string): Probe['took'] =>
  answer => {
    const ok = isRecord(answer) ? answer['ok'] : undefined
    const kind = isRecord(ok) ? ok['kind'] : undefined
    return typeof kind === 'string' ? kind !== never : undefined
  }

export const UNNAMED_CALL = 'the reference of the call cannot be worked out'

const said = (error: unknown): string => (error instanceof Error ? error.message : String(error))

function tookOf(owner: string, probe: Probe, asked: AskAnswer): boolean | string {
  if (asked.kind !== 'answered') return asked.diagnostic
  const reply = isRecord(asked.answer) ? asked.answer : {}
  if (reply['kind'] === 'refused') return `${owner} refused to say`
  if (reply['kind'] === 'unavailable') return String(reply['diagnostic'])
  return probe.took(reply['answer']) ?? `${owner} could not say whether it took the call`
}

/** A call stays with the slot that took it: the other slots it may have been placed on are asked, and one none of them took is on this slot. */
export function locating(ports: Locating): CallerPorts['where'] {
  const found = new Map<string | undefined, string>()
  const keep = ports.remembered ?? 4096
  const remember = (key: string | undefined, owner: string): void => {
    if (key === undefined) return
    if (found.size >= keep) found.delete(found.keys().next().value)
    found.set(key, owner)
  }
  async function among(asked: Asked, key: string | undefined): Promise<Placed> {
    const known = found.get(key)
    if (known !== undefined) return known === ports.self ? undefined : known
    const others = ports.others()
    if (others.length === 0) return undefined
    const probe = ports.probe(asked)
    const tenant = tenantCodec.encode(asked.tenant)
    if (!tenant.ok) return { unknown: 'the tenant has no text' }
    const { op, input } = probe
    const asking = { from: ports.self, tenant: tenant.value, session: asked.session, op, input }
    const answers = await Promise.all(
      others.map(owner =>
        ports.ask(owner, ports.topic, asking).then(
          answer => tookOf(owner, probe, answer),
          error => said(error),
        ),
      ),
    )
    const at = answers.indexOf(true)
    if (at >= 0) {
      remember(key, others[at] as string)
      return others[at]
    }
    const untold = answers.find(answer => typeof answer === 'string')
    if (untold !== undefined) return { unknown: untold }
    remember(key, ports.self)
    return undefined
  }
  return asked => {
    const call = ports.callOf?.(asked)
    const key = call === undefined ? undefined : `${asked.session}\n${call}`
    return among(asked, key).catch(error => ({ unknown: said(error) }))
  }
}
