import { accountCodec, organizationCodec, tenant, tenantCodec } from '@omne-harness/legal-identity'
import type { WorkSnapshot } from '@omne-harness/session-contract'
import type { HistoryPage } from '@omne-harness/session-reading'
import type { LineReads } from '../src/index.ts'

const organization = organizationCodec.parse('org_c0nf0rmance000000000000000')
const account = accountCodec.parse('acc_c0nf0rmance000000000000000')
if (!organization.ok || !account.ok) throw new Error('illegal test tenant')
const text = tenantCodec.encode(tenant(organization.value, account.value))
if (!text.ok) throw new Error('illegal test tenant')
export const TENANT = text.value
export const LINE = 'line-1'

const object = (entries: Readonly<Record<string, string>>) => ({
  kind: 'object',
  entries: Object.entries(entries).map(([key, value]) => ({
    key,
    value: { kind: 'string', value },
  })),
})
type Kept = Readonly<{ id: string; kind: string; payload: object }>
const message = (role: string, blocks: readonly object[]) => ({ message: { role, blocks } })

/** One line as Session has it: its history in order, and how its work stands. */
export function lineWorld() {
  const entries: Kept[] = []
  const add = (kind: string, payload: object) => {
    const id = `e${String(entries.length + 1)}`
    entries.push({ id, kind, payload })
    return id
  }
  const work = {
    session: LINE,
    lifecycle: 'active',
    run: { kind: 'active', initial: [] as string[] },
    pending: [] as string[],
    handed: [] as string[],
    segment: undefined as unknown,
    relation: undefined as unknown,
    attendance: undefined as unknown,
    backgroundCalls: [] as object[],
  }
  const state = {
    standing: 'work' as 'work' | 'none' | 'unavailable',
    pages: true,
    send: { kind: 'arrived' } as { kind: string },
    /** How many looks a sent input stays on its way for. */
    travels: 0,
  }
  const sent: { source: string; request: string; text: string }[] = []
  let entryReads = 0
  const pageOf =
    (kinds: readonly string[]): LineReads['saidAfter'] =>
    async ({ after }) => {
      if (!state.pages) return { kind: 'unavailable' }
      const from = after === null ? 0 : entries.findIndex(({ id }) => id === after) + 1
      const opened = entries.slice(0, from).filter(({ kind }) => kind === 'session.opened').length
      const value: HistoryPage = {
        entries: entries.slice(from).filter(({ kind }) => kinds.includes(kind)),
        next: null,
        segment: 1 + opened,
      }
      return { kind: 'read', value }
    }
  const SAID = ['message.user', 'message.system_reminder', 'session.opened']
  const reads: LineReads = {
    work: {
      async standing() {
        if (state.standing !== 'work') return { kind: state.standing }
        if (state.travels > 0 && (state.travels -= 1) === 0) work.pending = []
        const stands = work.run.kind === 'active' ? 'running' : 'quiet'
        return { kind: 'work', stands, work: work as unknown as WorkSnapshot }
      },
      async send({ source, request, input }) {
        if (state.send.kind !== 'arrived') return state.send as never
        const made = input(`in-${request}` as never, null) as unknown as {
          message: { blocks: { text: string }[] }
        }
        sent.push({ source, request, text: made.message.blocks[0]?.text ?? '' })
        if (state.travels > 0) work.pending = [`in-${request}`]
        return { kind: 'arrived', input: `in-${request}` as never }
      },
    },
    head: async () =>
      state.pages ? { kind: 'read', value: entries.at(-1)?.id ?? null } : { kind: 'unavailable' },
    saidAfter: pageOf(SAID),
    doneAfter: pageOf([...SAID, 'message.assistant', 'message.tool']),
    async entry({ entry }) {
      entryReads += 1
      return entries.find(({ id }) => id === entry) ?? null
    },
  }
  return {
    reads,
    work,
    state,
    sent,
    entryReads: () => entryReads,
    says: (words: string, more: readonly object[] = []) =>
      add('message.user', message('user', [{ kind: 'text', text: words }, ...more])),
    reminds: (words: string) =>
      add('message.system_reminder', message('system_reminder', [{ kind: 'text', text: words }])),
    calls(id: string, tool: string, args: Readonly<Record<string, string>>, result = 'done') {
      const call = { kind: 'tool_call', callId: id, name: tool, arguments: object(args) }
      add('message.assistant', message('assistant', [call]))
      const answer = [
        { kind: 'tool_result', callId: id },
        { kind: 'text', text: result },
      ]
      return add('message.tool', message('tool', answer))
    },
    handsOff: (ordinal: number) => add('session.opened', { ordinal }),
  }
}
