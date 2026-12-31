import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { drbProtocol } from '@omne-harness/drb-protocol'
import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import { scheduleProtocol } from '@omne-harness/schedule-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { connectStorage } from '@omne-harness/sqlite-provider'
import { socketOf } from '../../../src/daemon-supervision.ts'
import { savedLoginProof } from '../../r9/support.ts'
import { startSlots, until, type LabDaemon, type Placed } from '../../support/lab-placement.ts'
import {
  entriesOf,
  protocolTransport,
  readHistoryPage,
  readWholeHistory,
  savedCredentials,
  sessionRef,
  tenantOf,
  type ProtocolClients,
} from '../../support/protocol-clients.ts'

type UserMessage = Parameters<ProtocolClients['session']['send-input']>[0]['message']

const JSON_LIMITS = {
  maxBytes: 65_536,
  maxDepth: 16,
  maxItems: 256,
  maxMembers: 64,
  maxStringLength: 65_536,
  maxNumberLength: 64,
} as const

export function agentScheduleDefinition(label: string) {
  return {
    label,
    recurrence: {
      kind: 'cron',
      expression: '0 0 1 1 *',
      begin: '2027-01-01T00:00:00',
      until: null,
    },
    limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },
    purpose: {
      kind: 'execution',
      work: {
        kind: 'agent',
        instruction: {
          purpose: `run ${label}`,
          criteria: [{ statement: 'done', evidence: { kind: 'activity' } }],
          exits: [],
        },
        session: { mode: 'new' },
      },
      scope: { kind: 'fleet' },
      catchUp: { kind: 'none' },
      overlap: 'skip',
      misfire: null,
    },
  }
}

export const A_SCRIPT = {
  steps: [
    {
      when: { has: ['ask-k17-search'], lacks: ['call_k17_search'] },
      call: [
        {
          id: 'call_k17_search',
          tool: 'Sessions',
          arguments: { command: 'search', params: { exact: 'needle-k17-hit', limit: 1 } },
        },
      ],
    },
    { when: { has: ['ask-k17-search', 'call_k17_search'] }, say: 'k17-done' },
    { when: { has: ['seed-k17-first'] }, say: 'seeded-k17-first needle-k17-hit' },
    { when: { has: ['seed-k17-second'] }, say: 'seeded-k17-second needle-k17-hit' },
    {
      when: { has: ['k18-step-run'], lacks: ['call_k18_step'] },
      say: 'needle-k18-midrun-secret',
      call: [
        {
          id: 'call_k18_step',
          tool: 'TodoItems',
          arguments: { command: 'add', params: { text: 'k18-item' } },
        },
      ],
    },
    { when: { has: ['k18-step-run', 'call_k18_step'] }, say: 'k18-step-done', delayMs: 4000 },
    { when: { has: ['warmup-k18-title'] }, say: 'k18-warmed' },
    {
      when: { has: ['k26-plan-two'], lacks: ['call_k26_two'] },
      call: [
        {
          id: 'call_k26_two',
          tool: 'Schedules',
          arguments: {
            command: 'create',
            params: { definition: agentScheduleDefinition('k26-two') },
          },
        },
      ],
    },
    { when: { has: ['k26-plan-two', 'call_k26_two'] }, say: 'k26-two-done' },
    {
      when: { has: ['k26-plan-one'], lacks: ['call_k26_one'] },
      call: [
        {
          id: 'call_k26_one',
          tool: 'Schedules',
          arguments: {
            command: 'create',
            params: { definition: agentScheduleDefinition('k26-one') },
          },
        },
      ],
    },
    { when: { has: ['k26-plan-one', 'call_k26_one'] }, say: 'k26-one-done' },
    {
      when: { has: ['k27-two-cards'], lacks: ['call_k27_one'] },
      call: [
        {
          id: 'call_k27_one',
          tool: 'Shell',
          arguments: {
            command: 'execute',
            intent: 'k27 one',
            params: { script: 'echo k27-one-ok', outside: 'host' },
          },
        },
      ],
    },
    {
      when: { has: ['k27-two-cards', 'call_k27_one'], lacks: ['call_k27_two'] },
      call: [
        {
          id: 'call_k27_two',
          tool: 'Notifications',
          arguments: {
            command: 'send',
            params: { title: 'k27', body: 'k27-two', type: 'routine' },
          },
        },
      ],
    },
    { when: { has: ['k27-two-cards', 'call_k27_one', 'call_k27_two'] }, say: 'k27-done' },
    {
      when: { has: ['k28-propose'], lacks: ['call_k28_propose'] },
      call: [
        {
          id: 'call_k28_propose',
          tool: 'Tools',
          arguments: {
            command: 'execute',
            intent: 'k28 propose',
            params: {
              name: 'Goal',
              command: 'propose',
              arguments: {
                body: {
                  purpose: 'k28',
                  criteria: [
                    {
                      statement: 'k28 is noted',
                      evidence: { kind: 'file', path: 'k28.md' },
                      pass: { kind: 'shows', text: 'k28' },
                    },
                  ],
                },
              },
            },
          },
        },
      ],
    },
    { when: { has: ['k28-propose', 'call_k28_propose'] }, say: 'k28-done' },
    { when: { has: ['This is background call', 'k31-bg-shell'] }, say: 'k31-reminded' },
    {
      when: { has: ['k31-bg-shell'], lacks: ['call_k31_bg'] },
      call: [
        {
          id: 'call_k31_bg',
          tool: 'Shell',
          arguments: {
            command: 'execute',
            intent: 'k31 bg',
            params: { script: 'sleep 25; echo k31-bg-end', run_in_background: true },
          },
        },
      ],
    },
    { when: { has: ['k31-bg-shell', 'call_k31_bg'] }, say: 'k31-started' },
    { when: { has: ['k32-plugin-words'] }, say: 'k32-answered' },
    { when: { has: ['This is background call', 'k33-make-child'] }, say: 'k33-parent-reminded' },
    {
      when: { has: ['k33-make-child'], lacks: ['call_k33_dispatch'] },
      call: [
        {
          id: 'call_k33_dispatch',
          tool: 'Agents',
          arguments: {
            command: 'dispatch',
            intent: 'k33 child',
            params: { agent: 'coding', instruction: 'k33-child-task' },
          },
        },
      ],
    },
    { when: { has: ['k33-make-child', 'call_k33_dispatch'] }, say: 'k33-dispatched' },
    {
      when: { has: ['k33-wake-dispatch'], lacks: ['call_k33_wake'] },
      call: [{ id: 'call_k33_wake', tool: 'Agents', arguments: { command: 'list', params: {} } }],
    },
    { when: { has: ['k33-wake-dispatch', 'call_k33_wake'] }, say: 'k33-woke' },
    { when: { has: ['k33-child-task'] }, say: 'k33-child-done' },
    {
      when: { has: ['report the word spawned'], lacks: ['c_spawn_report'] },
      call: [
        {
          id: 'c_spawn_report',
          tool: 'Agents',
          arguments: { command: 'report', params: { text: 'spawned' } },
        },
      ],
    },
    { when: { has: ['report the word spawned', 'c_spawn_report'] }, say: 'spawned' },
    { when: { has: ['k61-hold-open'] }, say: 'k61-held-done', delayMs: 25000 },
    {
      when: { has: ['k34-diag-round'], lacks: ['call_k34_todo'] },
      call: [
        {
          id: 'call_k34_todo',
          tool: 'Files',
          arguments: { command: 'list', params: { path: '.' } },
        },
      ],
    },
    { when: { has: ['k34-diag-round', 'call_k34_todo'] }, say: 'k34-diag-done' },
    {
      when: { has: ['k35-code-nested'], lacks: ['call_k35_code'] },
      call: [
        {
          id: 'call_k35_code',
          tool: 'Code',
          arguments: {
            command: 'execute',
            intent: 'test call',
            code: 'const listed = await Files.list({ path: "." }); return { ok: true, count: Array.isArray(listed.entries) ? listed.entries.length : 0 }',
          },
        },
      ],
    },
    { when: { has: ['k35-code-nested', 'call_k35_code'] }, say: 'k35-code-done' },
    { when: { has: ['k61-queued-msg'] }, say: 'k61-done' },
  ],
}

export const INPUT_SOURCE_KEY = 'notesrc.saved'
export const INPUT_SOURCE_MANIFEST = JSON.stringify({
  schema: 1,
  name: 'notesrc',
  summary: 'Sends one input into a session through session.input-sources.',
  server: {
    needs: ['sessions'],
    members: [
      {
        point: 'session.input-sources',
        key: INPUT_SOURCE_KEY,
        data: {
          name: INPUT_SOURCE_KEY,
          label: 'Saved notes',
          accepts: { subject: 'member' },
          wake: 'as-requested',
        },
      },
      {
        point: 'access.protocols',
        key: 'notesrc-send/v1',
        module: 'protocol.js',
        export: 'make',
      },
    ],
  },
})

export const INPUT_SOURCE_PROTOCOL_JS = `const text = { kind: 'text' }
export function make() {
  return {
    contract: {
      name: 'notesrc-send',
      major: 1,
      operations: {
        deliver: {
          effect: 'commit',
          limit: 'small',
          body: { kind: 'object', fields: { to: { rule: text }, request: { rule: text }, words: { rule: text } } },
          result: text,
        },
      },
    },
    handlers: {
      async deliver(input, { ports }) {
        const ans = await ports.sessions.send({
          source: '${INPUT_SOURCE_KEY}',
          session: input.to,
          text: input.words,
          request: input.request,
          wake: true,
        })
        return { outcome: 'succeeded', body: JSON.stringify(ans) }
      },
    },
  }
}
`

export const CUSTOM_AGENT_MD = (name: string) =>
  `---\nname: ${name}\ntype: master\nsummary: Reviews one file.\n---\nYou review code.\n`

export function userMessageOf(id: string, text: string): UserMessage {
  const parsed = readJsonText(
    JSON.stringify({
      id: `msg_${id
        .replace(/[^a-zA-Z0-9]/gu, '')
        .padEnd(24, 'x')
        .slice(0, 32)}`,
      role: 'user',
      blocks: [{ kind: 'text', id: 'blk_1', visibility: { toHuman: true, toModel: true }, text }],
    }),
    JSON_LIMITS,
  )
  if (parsed.kind !== 'ok' || typeof parsed.value !== 'object' || parsed.value === null)
    throw new Error('invalid user message')
  return parsed.value as UserMessage
}

export function plainJson(value: unknown): unknown {
  return JSON.parse(writeJsonText(value as never))
}

export function drbClient(world: Placed, slot?: number) {
  const origin = slot === undefined ? world.lab.origin : world.lab.at(slot)
  return createClient(drbProtocol, protocolTransport(origin, savedCredentials(world.cli)))
}

export function scheduleClient(world: Placed, slot?: number) {
  const origin = slot === undefined ? world.lab.origin : world.lab.at(slot)
  return createClient(scheduleProtocol, protocolTransport(origin, savedCredentials(world.cli)))
}

export async function callPluginProtocol(
  world: Placed,
  path: string,
  body: Record<string, unknown>,
): Promise<Readonly<{ status: number; text: string }>> {
  const res = await fetch(`${world.lab.origin}/api/${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'omne-message-id': randomUUID(),
      authorization: `Bearer ${savedLoginProof(world.cli)}`,
      'omne-acting-tenant': world.tenant,
    },
    body: JSON.stringify(body),
  })
  return { status: res.status, text: await res.text() }
}

export async function lastToolTexts(world: Placed, session: string): Promise<readonly string[]> {
  const page = await readHistoryPage(world.clients(), world.tenant, session)
  return entriesOf(page)
    .filter(entry => entry.kind === 'message.tool')
    .flatMap(entry => {
      const blocks =
        (entry.payload['message'] as { blocks?: readonly Record<string, unknown>[] } | undefined)
          ?.blocks ?? []
      return blocks.flatMap(block => (typeof block['text'] === 'string' ? [block['text']] : []))
    })
}

export async function waitForStanding(lab: LabDaemon): Promise<void> {
  await startSlots(lab.origin, lab.slots)
  const sockets = dirname(socketOf(lab.stateRoot, { role: 'storage' }))
  type Standing = Readonly<{
    placing: boolean
    others: readonly Readonly<{ queued: number }>[]
  }>
  const ask = async (worker: string): Promise<Standing> => {
    const unit = await connectStorage(join(sockets, `${worker}.unit`))
    try {
      const ans = await unit.ask('tool.standing', null)
      if (ans.kind !== 'answered') throw new Error(JSON.stringify(ans))
      return ans.answer as Standing
    } finally {
      unit.close()
    }
  }
  await until(async () => {
    const [one, two, three] = await Promise.all([ask('worker-1'), ask('worker-2'), ask('worker-3')])
    return (
      one.placing &&
      two.placing &&
      three.placing &&
      three.others.length === 2 &&
      one.others.some(item => item.queued >= 5)
    )
  }, 'all three workers to hear callPlacement standing')
}

/** Who holds a domain for up to three minutes from now, each change with the milliseconds since the start: stop it to read them. */
export function holdersOver(
  lab: LabDaemon,
  tenant: string,
  domain: string,
): () => Promise<readonly string[]> {
  const began = Date.now()
  const seen: string[] = []
  let last: string | null = null
  let watching = true
  const polled = (async () => {
    while (watching && Date.now() - began < 180_000) {
      const now = String(await lab.holderOf(tenant, domain).catch(() => 'unreadable'))
      if (now !== last) seen.push(`+${String(Date.now() - began)}ms ${now}`)
      last = now
      await new Promise(done => setTimeout(done, 100))
    }
  })()
  return async () => {
    watching = false
    await polled
    return seen
  }
}

export function parseDaemonLines(out: string): readonly Record<string, unknown>[] {
  return out
    .split('\n')
    .filter(line => line.trim().startsWith('{'))
    .flatMap(line => {
      try {
        return [JSON.parse(line) as Record<string, unknown>]
      } catch {
        return []
      }
    })
}

export function childPidOf(
  lines: readonly Record<string, unknown>[],
  role: 'worker' | 'storage',
  slot?: number,
): number {
  let pid = 0
  for (const line of lines) {
    if (line['kind'] === 'startup-result' && Array.isArray(line['children'])) {
      for (const child of line['children'] as Record<string, unknown>[]) {
        if (child['role'] === role && (role === 'storage' || child['slot'] === slot))
          pid = Number(child['pid'])
      }
    }
    if (
      (line['kind'] === 'child-started' ||
        (line['kind'] === 'child-restarted' && line['accepting'] === true)) &&
      line['role'] === role &&
      (role === 'storage' || Number(line['slot']) === slot)
    )
      pid = Number(line['pid'])
  }
  return pid
}

export async function isRunActive(world: Placed, session: string): Promise<boolean> {
  const page = await readWholeHistory(world.clients(), world.tenant, session)
  const entries = entriesOf(page)
  const started = entries.filter(entry => entry.kind === 'run.started').length
  const ended = entries.filter(entry => entry.kind === 'run.terminal').length
  return started > ended
}

export async function setSessionMode(
  world: Placed,
  session: string,
  mode: 'never' | 'auto_permission' | 'bypass-permissions',
): Promise<void> {
  const client = world.clients().session
  const target = { tenant: tenantOf(world.tenant), session: sessionRef(session) }
  const current = await client['read-permission-mode'](target)
  if (current.outcome !== 'succeeded') throw new Error(`read-permission-mode: ${current.outcome}`)
  if (current.body.mode === mode) return
  const changed = await client['change-permission-mode']({
    ...target,
    mode,
    expectedRevision: current.body.revision,
  })
  if (changed.outcome !== 'succeeded' && changed.outcome !== 'no-change')
    throw new Error(`change-permission-mode: ${changed.outcome}`)
}

export async function fastRoundOf(world: Placed, session: string, words: string): Promise<void> {
  const clients = world.clients()
  const before = entriesOf(await readWholeHistory(clients, world.tenant, session)).filter(
    entry => entry.kind === 'run.terminal',
  ).length
  const tag = randomUUID().replaceAll('-', '').slice(0, 16)
  const sent = await clients.session['send-input']({
    tenant: tenantOf(world.tenant),
    session: sessionRef(session),
    acceptId: `acc-${tag}`,
    inputId: `inp-${tag}`,
    message: userMessageOf(tag, words),
  })
  if (sent.outcome !== 'succeeded') throw new Error(`send-input ${words}: ${sent.outcome}`)
  await until(async () => {
    const now = entriesOf(await readWholeHistory(clients, world.tenant, session)).filter(
      entry => entry.kind === 'run.terminal',
    ).length
    return now > before
  }, `fastRoundOf(${words}) on ${session}`)
}

export async function waitPendingCard(world: Placed, session: string) {
  const client = world.clients().humanIntervention
  const tenant = tenantOf(world.tenant)
  let found:
    | Readonly<{
        requestId: string
        cardId: string
        revision: string
        options: readonly string[]
      }>
    | undefined
  await until(async () => {
    const listed = await client['list-cards']({
      tenant,
      filter: {
        states: ['pending'],
        sessionRef: sessionRef(session),
      },
      cursor: null,
      limit: 10 as never,
    })
    if (listed.outcome !== 'succeeded') return false
    const item = (listed.body as { items?: readonly Record<string, unknown>[] }).items?.[0]
    const card = item?.['card'] as
      | {
          ref?: { request?: { requestId?: string }; cardId?: string }
          revision?: string
          question?: { options?: readonly { id: string }[] }
        }
      | undefined
    const requestId = card?.ref?.request?.requestId
    const cardId = card?.ref?.cardId
    const revision = card?.revision
    if (!requestId || !cardId || !revision) return false
    const options = (card?.question?.options ?? []).map(option => option.id)
    found = { requestId, cardId, revision, options }
    return true
  }, `pending card on ${session}`)
  return found!
}
