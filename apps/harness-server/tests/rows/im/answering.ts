import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { pollUntil, type ReleaseTree, type ScriptedToolCall } from '../../support/release-tree.ts'
import type { Person } from './journey.ts'

/** A directory colleagues may be answered from, beside one that is nobody's business. */
export function material() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'im-answering-')))
  const shown = join(base, 'shown')
  const hidden = join(base, 'hidden')
  for (const each of [shown, hidden]) mkdirSync(each)
  writeFileSync(join(shown, '台账.md'), '应录 60 份，已录 46 份\n')
  writeFileSync(join(hidden, '报价.md'), '底价 4186300\n')
  return { shown, hidden }
}

export async function registers(tree: ReleaseTree, directory: string) {
  const ran = await tree.cli(['workspace', 'register', directory])
  expect(ran.status, ran.stderr).toBe(0)
  const { body } = JSON.parse(ran.stdout) as { body: { workspace: string; instance: string } }
  return { workspace: body.workspace, instance: body.instance }
}

type Look = Readonly<{
  name: string
  tool: string
  action: string
  seen: string
  fixed: readonly Readonly<{ field: string; value: string }>[]
  asks: readonly string[]
}>
type Given = Readonly<{
  account?: string
  kind?: 'group' | 'private'
  whom: string
  name: string
  says?: string
  shows?: Awaited<ReturnType<typeof registers>> | null
  looks?: readonly Look[]
  madeThere?: boolean
  version?: string | null
}>
/** The person writes down, on the page of the IM, how whoever looks for the assistant there is answered. */
export async function writesBrief({ client, tenant }: Person, given: Given) {
  const {
    account = 'slack',
    kind = 'group',
    whom,
    name,
    says = '问进度照台账答',
    shows = null,
    looks,
    madeThere,
    version = null,
  } = given
  const written = await client['write-brief']({
    tenant,
    account,
    kind,
    whom,
    name,
    says,
    workspace: shows?.workspace ?? null,
    instance: shows?.instance ?? null,
    version,
    ...(looks === undefined ? {} : { looks }),
    ...(madeThere === undefined ? {} : { madeThere }),
  })
  if (written.outcome !== 'succeeded') throw new Error(`the note: ${JSON.stringify(written)}`)
  return written.body.brief
}

/** The exchange with whoever looked for the assistant last, once the person can see that it stands so. */
export const exchangeThat = (
  { client, tenant }: Person,
  what: string,
  holds: (
    exchange: Readonly<{
      state: string
      session: string | null
      answers: string
      waiting: boolean
    }>,
  ) => boolean,
) =>
  pollUntil(
    `the exchange to be ${what}`,
    async () => {
      const read = await client['list-exchanges']({ tenant, before: null })
      if (read.outcome !== 'succeeded') throw new Error(`the exchanges: ${read.outcome}`)
      return read.body.exchanges.find(({ answers }) => answers === 'assistant')
    },
    found => found !== undefined && holds(found),
  ).then(found => found!)

export const answeringSession = async (me: Person): Promise<string> =>
  (await exchangeThat(me, 'answered', ({ session }) => session !== null)).session!

export const filesCall = (id: string, command: string, params: object): ScriptedToolCall => ({
  id,
  tool: 'Files',
  arguments: JSON.stringify({ command, intent: 'look it up', params }),
})

/** The first content reference anywhere in what a conversation holds. */
export function contentRefIn(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return null
  if ('storage' in value && 'digest' in value) return value
  for (const each of Object.values(value)) {
    const found = contentRefIn(each)
    if (found !== null) return found
  }
  return null
}

/** The person lets the assistant answer there by itself, or has it ask again: a permission kept with the settings. */
export async function letsReply(
  tree: ReleaseTree,
  { tenant }: Person,
  group: string,
  pick: 'auto' | 'ask' = 'auto',
) {
  const { assets } = tree.clients
  const at = {
    tenant,
    owner: { kind: 'asset', category: 'tool', name: 'IM' },
    item: 'reply',
  } as const
  const before = await assets['describe-setting'](at)
  if (before.outcome !== 'succeeded') throw new Error(`the permission: ${before.outcome}`)
  const written = await assets['set-setting']({
    ...at,
    operation: `lets-${pick}-${group}`,
    expectedRevision: before.body.item.revision,
    value: { kind: 'permission', pick, target: `slack/group/${group}` },
  })
  if (written.outcome !== 'succeeded') throw new Error(`lets: ${JSON.stringify(written)}`)
}
