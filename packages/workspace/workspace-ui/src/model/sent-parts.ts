import { digestOf } from '@omne-harness/file-view-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { PART_BYTES } from './file-parts.ts'
import type { WatchedInstance } from './file-watch.ts'
import { writeNameOf } from './save-names.ts'
import { readRefusal } from './words.ts'
import { notDone, unavailable, UNKNOWN, type NotWritten } from './write-ends.ts'

type Client = Pick<ClientOf<WorkspaceProtocol>, 'send-file-part' | 'merge-files'>
type Given = Parameters<Client['merge-files']>[0]['base']
type Role = Parameters<Client['send-file-part']>[0]['of']

/** What fits in one request, as text, with room for what goes with it. */
export const WHOLE_BYTES = 700 * 1024
const DELIVERIES = 3

type Parts = Readonly<{ of: Role; bytes: Uint8Array }>

const partsOf = (bytes: Uint8Array): readonly Uint8Array[] =>
  Array.from({ length: Math.ceil(bytes.byteLength / PART_BYTES) }, (_, index) =>
    bytes.slice(index * PART_BYTES, (index + 1) * PART_BYTES),
  )

type Sending = Readonly<{ at: WatchedInstance; id: string; parts: readonly Parts[] }>

async function sendPart(
  client: Client,
  at: WatchedInstance,
  id: string,
  { of, bytes, index }: Parts & Readonly<{ index: number }>,
): Promise<NotWritten | null> {
  const version = await digestOf(bytes)
  const body = { ...at, operation: writeNameOf(id), of, index, version, bytes }
  for (let delivery = 1; ; delivery += 1) {
    const answer = await client['send-file-part'](body)
    switch (answer.outcome) {
      case 'succeeded':
        return null
      case 'limited':
        return unavailable('服务正在收别的大文件，稍后再存')
      case 'conflict':
        return UNKNOWN
      default: {
        const failed = notDone(answer)
        if (failed.kind !== 'unknown') return failed
        if (delivery === DELIVERIES) return unavailable(readRefusal('unavailable'))
      }
    }
  }
}

/** The contents as a request carries them: the long ones by their parts, which are sent before it. */
export async function givenAs<const R extends Role>(
  contents: Readonly<Record<R, Uint8Array>>,
): Promise<Readonly<{ bodies: Record<R, Given>; parts: readonly Parts[] }>> {
  const all = Object.entries(contents) as [R, Uint8Array][]
  const isLong = all.reduce((sum, [, { byteLength }]) => sum + byteLength, 0) > WHOLE_BYTES
  const parts: Parts[] = []
  const bodies: [R, Given][] = []
  for (const [of, bytes] of all)
    if (!isLong || bytes.byteLength <= WHOLE_BYTES / 3) bodies.push([of, { kind: 'whole', bytes }])
    else {
      const count = partsOf(bytes).length
      parts.push({ of, bytes })
      bodies.push([of, { kind: 'parts', count, version: await digestOf(bytes) }])
    }
  return { bodies: Object.fromEntries(bodies) as Record<R, Given>, parts }
}

type Wanted = Readonly<{ of: Role; missing: readonly number[] | 'all' }>
async function send(
  client: Client,
  { at, id, parts }: Sending,
  wanted?: Wanted,
): Promise<NotWritten | null> {
  for (const { of, bytes } of parts) {
    if (wanted !== undefined && wanted.of !== of) continue
    for (const [index, part] of partsOf(bytes).entries()) {
      if (Array.isArray(wanted?.missing) && !wanted.missing.includes(index)) continue
      const failed = await sendPart(client, at, id, { of, bytes: part, index })
      if (failed !== null) return failed
    }
  }
  return null
}

export const wantedOf = (
  body:
    | Readonly<{ why: 'parts-missing'; of: Role; missing: readonly number[] }>
    | Readonly<{ why: 'parts-unseen'; of: Role }>,
): Wanted => ({ of: body.of, missing: body.why === 'parts-missing' ? body.missing : 'all' })

/** Asks with the parts sent before, and sends again those that did not come through. */
export async function withParts<A, B>(
  client: Client,
  sending: Sending,
  ask: () => Promise<A>,
  read: (
    answer: A,
  ) => Readonly<{ kind: 'answer'; answer: B }> | (Readonly<{ kind: 'wanted' }> & Wanted),
): Promise<B | NotWritten> {
  let failed = await send(client, sending)
  for (let delivery = 1; failed === null; delivery += 1) {
    const answer = read(await ask())
    if (answer.kind === 'answer') return answer.answer
    if (delivery === DELIVERIES) return unavailable('没有交全，再存一次')
    failed = await send(client, sending, answer)
  }
  return failed
}
