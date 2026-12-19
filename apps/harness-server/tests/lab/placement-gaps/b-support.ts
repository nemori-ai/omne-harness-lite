import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { JsonValue } from '@omne-harness/json-text'
import { mcpProtocol } from '@omne-harness/mcp-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { toolProtocol } from '@omne-harness/tool-protocol'
import { savedLoginProof } from '../../r9/support.ts'
import {
  PLACES,
  startSlots,
  until,
  type LabDaemon,
  type Placed,
  type Placement,
} from '../../support/lab-placement.ts'
import {
  protocolTransport,
  savedCredentials,
  sessionRef,
  tenantOf,
} from '../../support/protocol-clients.ts'

export const SCRATCH_ROOT = '/tmp/bw2333-red-b'

export const DEFAULT_CHAT_MODEL = 'openai/gpt-6.2-sol'

const holdShellCalls = (tag: string, count: number) => {
  const readyDir = join(SCRATCH_ROOT, `${tag}-ready`)
  const doneDir = join(SCRATCH_ROOT, `${tag}-done`)
  const gate = join(SCRATCH_ROOT, `${tag}.gate`)
  return Array.from({ length: count }, (_, idx) => ({
    id: `call_k53_${tag.replaceAll('-', '_')}_${String(idx)}`,
    tool: 'Shell',
    arguments: {
      command: 'execute',
      intent: 'hold host acquisition',
      params: {
        run_in_background: true,
        script: `mkdir -p "${readyDir}" "${doneDir}" && : > "${readyDir}/$$-${String(idx)}" && while [ ! -f "${gate}" ]; do sleep 0.1; done && : > "${doneDir}/$$-${String(idx)}"`,
      },
    },
  }))
}

const streamShellCall = (tag: string) => {
  const ready = join(SCRATCH_ROOT, `${tag}.ready`)
  const gate = join(SCRATCH_ROOT, `${tag}.gate`)
  return [
    {
      id: `call_k312_${tag.replaceAll('-', '_')}`,
      tool: 'Shell',
      arguments: {
        command: 'execute',
        intent: 'emit live tool output',
        params: {
          script: `printf 'tick-k312-1\\n' && : > "${ready}" && while [ ! -f "${gate}" ]; do sleep 0.05; done && printf 'tick-k312-2\\n'`,
        },
      },
    },
  ]
}

export const BASE_SCRIPT = {
  usage: true,
  steps: [
    {
      when: { has: ['检验档位 k23', '"effort":"low"'], lacks: [] },
      say: '档位已更新为 low。',
    },
    { when: { has: ['检验档位 k23'], lacks: [] }, say: '档位仍是旧值。' },
    {
      when: { has: ['预热偏好 k23'], lacks: ['检验档位 k23', '调用端点 k312mcp'] },
      say: '预热完毕。',
    },
    {
      when: { has: ['流式续收 k311'], lacks: [] },
      delayMs: 2500,
      text: { seed: 7, bytes: 1024 },
    },
    {
      when: { has: ['实时帧 k312-together'], lacks: ['call_k312_k312_together'] },
      call: streamShellCall('k312-together'),
    },
    {
      when: { has: ['实时帧 k312-together', 'call_k312_k312_together'], lacks: [] },
      say: '工具流结束。',
    },
    {
      when: { has: ['实时帧 k312-apart'], lacks: ['call_k312_k312_apart'] },
      call: streamShellCall('k312-apart'),
    },
    {
      when: { has: ['实时帧 k312-apart', 'call_k312_k312_apart'], lacks: [] },
      say: '工具流结束。',
    },
    {
      when: { has: ['调用端点 k312mcp'], lacks: ['call_k312_mcp'] },
      call: [
        {
          id: 'call_k312_mcp',
          tool: 'Tools',
          arguments: {
            command: 'execute',
            intent: 'call shop echo',
            params: { name: 'mcp__shop', command: 'echo', arguments: { text: 'ping' } },
          },
        },
      ],
    },
    {
      when: { has: ['调用端点 k312mcp', 'call_k312_mcp'], lacks: [] },
      say: '端点调用结束。',
    },
    {
      when: { has: ['占满配额 k53-together'], lacks: ['call_k53_k53_together_0'] },
      call: holdShellCalls('k53-together', 8),
    },
    {
      when: { has: ['占满配额 k53-together', 'call_k53_k53_together_0'], lacks: [] },
      say: '释放完毕。',
    },
    {
      when: { has: ['占满配额 k53-apart'], lacks: ['call_k53_k53_apart_0'] },
      call: holdShellCalls('k53-apart', 8),
    },
    {
      when: { has: ['占满配额 k53-apart', 'call_k53_k53_apart_0'], lacks: [] },
      say: '释放完毕。',
    },
    {
      when: { has: ['第六十五次 k53'], lacks: ['call_k53_probe'] },
      call: [
        {
          id: 'call_k53_probe',
          tool: 'Files',
          arguments: { command: 'list', params: { path: '.' } },
        },
      ],
    },
    {
      when: { has: ['第六十五次 k53', 'call_k53_probe', 'todo.md'], lacks: [] },
      say: '第六十五次通过。',
    },
    {
      when: { has: ['第六十五次 k53', 'call_k53_probe'], lacks: ['todo.md'] },
      say: '配额已满。',
    },
    { when: { has: ['第二轮续写 k62'], lacks: [] }, say: '第二轮完成。' },
    {
      when: { has: ['第一轮推理 k62'], lacks: ['第二轮续写 k62'] },
      reasoning: { seed: 1, bytes: 64 },
      say: '第一轮完成。',
    },
    {
      when: { has: ['统计用量 k67'], lacks: ['call_k67_list'] },
      call: [
        {
          id: 'call_k67_list',
          tool: 'Files',
          arguments: { command: 'list', params: { path: '.' } },
        },
      ],
    },
    {
      when: { has: ['统计用量 k67', 'call_k67_list'], lacks: [] },
      say: '统计完毕。',
    },
  ],
}

export function prepareScratch(): void {
  mkdirSync(SCRATCH_ROOT, { recursive: true })
}

export function resetFiles(...names: readonly string[]): void {
  prepareScratch()
  for (const name of names) rmSync(join(SCRATCH_ROOT, name), { recursive: true, force: true })
}

export function readyCount(tag: string): number {
  try {
    return readdirSync(join(SCRATCH_ROOT, `${tag}-ready`)).length
  } catch {
    return 0
  }
}

export function doneCount(tag: string): number {
  try {
    return readdirSync(join(SCRATCH_ROOT, `${tag}-done`)).length
  } catch {
    return 0
  }
}

export function writeScriptFile(lab: LabDaemon, content: string): void {
  writeFileSync(join(lab.root, 'script.json'), content)
}

export function restoreBaseScript(lab: LabDaemon): void {
  writeScriptFile(lab, JSON.stringify(BASE_SCRIPT))
}

export const jsonString = (value: string): JsonValue => ({ kind: 'string', value })
export const jsonBool = (value: boolean): JsonValue => ({ kind: 'boolean', value })
export const jsonObject = (entries: Readonly<Record<string, JsonValue>>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(entries).map(([key, value]) => ({ key, value })),
})

export function toolClient(world: Placed) {
  return createClient(
    toolProtocol,
    protocolTransport(world.lab.origin, savedCredentials(world.cli)),
  )
}

export function mcpClient(world: Placed) {
  return createClient(mcpProtocol, protocolTransport(world.lab.origin, savedCredentials(world.cli)))
}

export function outRecords(lab: LabDaemon): Record<string, unknown>[] {
  return lab
    .out()
    .split('\n')
    .flatMap(line => {
      const trimmed = line.trim()
      if (!trimmed.startsWith('{')) return []
      try {
        return [JSON.parse(trimmed) as Record<string, unknown>]
      } catch {
        return []
      }
    })
}

export function workerPid(lab: LabDaemon, slot: number): number {
  const records = outRecords(lab)
  const restarted = records.findLast(
    rec => rec['kind'] === 'child-restarted' && Number(rec['slot']) === slot,
  )
  if (restarted !== undefined) {
    const pid = Number(restarted['pid'])
    if (Number.isInteger(pid) && pid > 1) return pid
  }
  const startup = records.find(rec => rec['kind'] === 'startup-result')
  const children = (startup?.['children'] as readonly Record<string, unknown>[] | undefined) ?? []
  const child = children.find(item => Number(item['slot']) === slot)
  const pid = Number(child?.['pid'])
  if (!Number.isInteger(pid) || pid <= 1)
    throw new Error(`no valid worker pid for slot ${String(slot)}`)
  return pid
}

export async function touchUnitOnSlot(
  world: Placed,
  slot: number,
  sessionName: string,
): Promise<number> {
  const response = await fetch(`${world.lab.at(slot)}/api/session/v1/send-input`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'omne-message-id': randomUUID(),
      authorization: `Bearer ${savedLoginProof(world.cli)}`,
      'omne-acting-tenant': world.tenant,
    },
    body: JSON.stringify({ session: sessionName, text: 'x' }),
  })
  return response.status
}

export async function crashSlot1(
  world: Placed,
  session: string,
  moveSession: boolean,
): Promise<Readonly<{ restartedPid: number; holderAfter: string | undefined }>> {
  const { lab, tenant } = world
  if (moveSession) {
    // Only a slot that runs scans the sessions owed work and tells of one whose holder fell.
    await startSlots(lab.origin, lab.slots)
    await touchUnitOnSlot(world, 1, `-beside-${randomUUID().slice(0, 8)}`)
    await touchUnitOnSlot(world, 1, session)
  }
  const beforeRecords = outRecords(lab).length
  const pid = workerPid(lab, 1)
  process.kill(pid, 'SIGKILL')
  if (moveSession) {
    await until(
      async () => {
        const owner = await lab.holderOf(tenant, sessionDomainOf(tenant, session))
        return owner !== undefined && owner !== 'worker-1'
      },
      `session ${session} to move off worker-1`,
      120_000,
    )
  }
  await until(
    () =>
      outRecords(lab)
        .slice(beforeRecords)
        .some(rec => rec['kind'] === 'child-restarted' && Number(rec['slot']) === 1),
    'worker-1 to restart',
    180_000,
  )
  const holderAfter = await lab.holderOf(tenant, sessionDomainOf(tenant, session))
  return { restartedPid: workerPid(lab, 1), holderAfter }
}

export async function createSessionOnSlot(world: Placed, slot: number): Promise<string> {
  const created = await world.clients(slot).session['create-session']({
    createCallId: `create-${randomUUID()}`,
    definition: 'coding',
    purpose: 'quota-holder',
  })
  if (created.outcome !== 'succeeded')
    throw new Error(`create-session failed: ${JSON.stringify(created)}`)
  return String(created.body.session)
}

export async function startInput(
  world: Placed,
  session: string,
  text: string,
  extraArgs: readonly string[] = [],
): Promise<void> {
  const deadline = Date.now() + 15_000
  for (;;) {
    const sent = await world.omne([
      'send-input',
      '--tenant',
      world.tenant,
      '--session',
      session,
      '--text',
      text,
      ...extraArgs,
    ])
    if (sent.status === 0) return
    const combined = `${sent.stdout}${sent.stderr}`
    if (!combined.includes('the model was not selected') || Date.now() >= deadline) {
      throw new Error(`send-input failed: ${combined}`)
    }
    await new Promise(done => setTimeout(done, 250))
  }
}

export async function roundWithModel(
  world: Placed,
  session: string,
  model: string,
  text: string,
): Promise<string> {
  const before = (
    await world.omne(['read-history', '--tenant', world.tenant, '--session', session])
  ).stdout
  const runs = (raw: string): number =>
    raw.split('\n').filter(line => /run\.terminal: .* ended: /u.test(line)).length
  await startInput(world, session, text, ['--model', model])
  let history = ''
  await until(async () => {
    history = (await world.omne(['read-history', '--tenant', world.tenant, '--session', session]))
      .stdout
    return runs(history) > runs(before)
  }, `the run of ${session} to end`)
  return history
}

export async function readDiagnostics(world: Placed, session: string) {
  const page = await world.clients().sessionDiagnostics['read-session-diagnostics']({
    tenant: tenantOf(world.tenant),
    session: sessionRef(session),
    cursor: null,
    run: null,
    pageBytes: '262144' as never,
  })
  if (page.outcome !== 'succeeded')
    throw new Error(`read-session-diagnostics failed: ${JSON.stringify(page)}`)
  return page.body
}

export async function cancelOpenRuns(world: Placed, session: string): Promise<void> {
  const body = await readDiagnostics(world, session).catch(() => null)
  if (body === null) return
  for (const run of body.runs) {
    if (run.terminal !== null) continue
    await world
      .clients()
      .session['cancel-run']({
        tenant: tenantOf(world.tenant),
        session: sessionRef(session),
        controlId: `cancel-${randomUUID()}`,
        run: run.run,
        urgency: 'force',
      })
      .catch(() => undefined)
  }
}

export async function setOrdinarySetting(
  world: Placed,
  owner: Readonly<{ kind: 'asset'; category: string; name: string }>,
  item: string,
  value: JsonValue,
): Promise<void> {
  const tenant = tenantOf(world.tenant)
  const { assets } = world.clients()
  let current = await assets['describe-setting']({ tenant, owner, item })
  await until(async () => {
    current = await assets['describe-setting']({ tenant, owner, item })
    return current.outcome === 'succeeded'
  }, `describe-setting ${owner.category}/${owner.name}.${item}`)
  if (current.outcome !== 'succeeded') throw new Error('unreachable')
  const written = await assets['set-setting']({
    tenant,
    owner,
    item,
    operation: `set-${owner.name}-${item}-${randomUUID().slice(0, 8)}`,
    expectedRevision: current.body.item.revision,
    value: { kind: 'ordinary', value: value as never },
  })
  if (written.outcome !== 'succeeded')
    throw new Error(`set-setting ${item} failed: ${JSON.stringify(written)}`)
}

export async function setPermissionSetting(
  world: Placed,
  owner: Readonly<{ kind: 'asset'; category: string; name: string }>,
  item: string,
  pick: string,
): Promise<void> {
  const tenant = tenantOf(world.tenant)
  const { assets } = world.clients()
  let current = await assets['describe-setting']({ tenant, owner, item })
  await until(async () => {
    current = await assets['describe-setting']({ tenant, owner, item })
    return current.outcome === 'succeeded' && current.body.item.kind === 'permission'
  }, `permission setting ${owner.category}/${owner.name}.${item}`)
  if (current.outcome !== 'succeeded') throw new Error('unreachable')
  const written = await assets['set-setting']({
    tenant,
    owner,
    item,
    operation: `set-${owner.name}-${item}-${randomUUID().slice(0, 8)}`,
    expectedRevision: current.body.item.revision,
    value: { kind: 'permission', pick },
  })
  if (written.outcome !== 'succeeded')
    throw new Error(`set-setting ${item} failed: ${JSON.stringify(written)}`)
}

export async function querySessionAndTenantUsage(world: Placed) {
  const range = ['--since', '2020-01-01T00:00:00Z', '--before', '2030-01-01T00:00:00Z']
  const [bySession, byTenant, records] = await Promise.all([
    world.omne([
      'query-usage',
      ...range,
      '--zone',
      'UTC',
      '--session',
      world.first,
      '--group-by',
      'source',
    ]),
    world.omne(['query-usage', ...range, '--zone', 'UTC', '--group-by', 'source']),
    world.omne(['list-usage-records', ...range, '--session', world.first, '--limit', '50']),
  ])
  if (bySession.status !== 0 || byTenant.status !== 0 || records.status !== 0) {
    const said = [bySession, byTenant, records].map(
      run => `${String(run.status)} ${run.stderr}${run.stdout}`,
    )
    throw new Error(`usage cli failed: ${said.join(' | ')}`)
  }
  const sessionBody = bySession.result?.['body'] as {
    total: { calls: number }
    groups: readonly { key: readonly (string | null)[]; measures: { calls: number } }[]
  }
  const tenantBody = byTenant.result?.['body'] as { total: { calls: number } }
  const recordsBody = records.result?.['body'] as {
    entries: readonly { subject: { kind: string } }[]
  }
  return {
    sessionCalls: sessionBody.total.calls,
    tenantCalls: tenantBody.total.calls,
    sources: sessionBody.groups.map(group => [group.key[0], group.measures.calls]),
    recordKinds: recordsBody.entries.map(entry => entry.subject.kind).sort(),
  }
}

export function firstSlotOf(placement: Placement): number {
  return PLACES[placement].first
}
