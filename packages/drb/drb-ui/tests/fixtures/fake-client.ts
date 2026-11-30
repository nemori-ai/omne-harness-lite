import { readJsonText, type JsonLimits } from '@omne-harness/json-text'
import { drbProtocol, type DrbProtocol } from '@omne-harness/drb-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'

type Name = keyof DrbProtocol['operations']
export type Wire = Readonly<{ outcome: string; body?: unknown }>
export type Script = Partial<Record<Name, (body: any) => Wire>>
export type Sent = Readonly<{ name: Name; body: any }>

const limits: JsonLimits = {
  maxBytes: 1_000_000,
  maxDepth: 64,
  maxItems: 100_000,
  maxMembers: 1000,
  maxStringLength: 100_000,
  maxNumberLength: 100,
}

export const tree = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new Error('not JSON')
  return read.value
}

/** Reads a wire answer by the codec of its outcome, as the protocol client does: instants and JSON come out as values. */
function local(name: Name, wire: Wire) {
  if (wire.body === undefined) return { outcome: wire.outcome }
  const codec = (drbProtocol.operations[name].outcomes as Record<string, any>)[wire.outcome]
  const read = codec.read(tree(wire.body), limits)
  if (!read.ok) throw new Error(`${name} ${wire.outcome} sample did not read`)
  return { outcome: wire.outcome, body: read.value }
}

/** A drbs/v1 client that answers each call by the script, and an observation the test feeds. */
export function scriptedClient(script: Script) {
  const sent: Sent[] = []
  const frames: (() => void)[] = []
  const operation = (name: Name) => async (body: unknown) => {
    sent.push({ name, body })
    const answer = script[name]
    if (answer === undefined) throw new Error(`no answer for ${name}`)
    return local(name, answer(body))
  }
  let waiting: (() => void) | null = null
  let pending = 0
  async function* changed(_open: unknown, options: { signal: AbortSignal }) {
    for (;;) {
      while (pending === 0) {
        if (options.signal.aborted) return 'unavailable'
        await new Promise<void>(resolve => (waiting = resolve))
      }
      pending -= 1
      yield { kind: 'changed' as const }
    }
  }
  frames.push(() => {
    pending += 1
    waiting?.()
  })
  const client = Object.fromEntries([
    ...Object.keys(drbProtocol.operations).map(name => [name, operation(name as Name)]),
    ['observe', { changed }],
  ]) as unknown as ClientOf<DrbProtocol>
  return {
    client,
    sent,
    script,
    names: () => sent.map(each => each.name),
    last: (name: Name) => [...sent].reverse().find(each => each.name === name)?.body,
    change: () => frames[0]!(),
  }
}
