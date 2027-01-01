// @module-tag slow
// Starts the release tree: agents with and without a check of their own, side by side in one tenant.
import { expect, it } from 'vitest'
import { programItemOf, type LoopExtensionDeclaration } from '@omne-harness/agent-contract'
import type { BuiltinExtensions } from '@omne-harness/loop-extension-contract'
import { faceOf } from '../../governance/tenant-settings-support.ts'
import { inWorkspace, write, type Ask } from '../../self-extension/support.ts'
import { cliOk, extensions, files, plan, planner } from '../../support/planned-model.ts'
import { historyOf, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import { tenantOf } from './support.ts'

const GATE: LoopExtensionDeclaration = {
  name: 'gate',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'gate' },
  onlyWhereNamed: true,
}
const SCRIPT: LoopExtensionDeclaration = {
  name: 'script',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'command', interpreter: 'node', entry: 'veto.mjs', timeout: 'PT30S' },
  onlyWhereNamed: true,
}
const VETO_SCRIPT = `
for await (const chunk of process.stdin) void chunk
process.stdout.write(JSON.stringify({ kind: 'veto', reason: 'the script says no' }))
`

const agentMd = (name: string, checks: readonly string[]) => `---
name: ${name}
type: master
summary: Reads files.
references:
  - { category: tool, name: Files, resident: true }
${checks.map(check => `  - ${check}`).join('\n')}
---
You read files.
`
const named = (name: string, optional = false) =>
  `{ category: loop-extension, name: ${name}${optional ? ', optional: true' : ''} }`

async function publish(ask: Ask, name: string, checks: readonly string[]) {
  const said = await ask(
    [write(`work/${name}/AGENT.md`, agentMd(name, checks))],
    [
      extensions('publish', {
        id: `publish-${name}`,
        category: 'AgentDefinition',
        name,
        dir: `work/${name}`,
      }),
    ],
  )
  expect(said).toContain('done OmneExtensions publish')
}

/** Where the workspace of the tree is, as the command line names it. */
async function placeOf(tree: ReleaseTree): Promise<readonly string[]> {
  const listed = (await cliOk(tree, ['workspace', 'list'])).body['workspaces']
  const [{ workspace }] = listed as [{ workspace: string }]
  const shown = (await cliOk(tree, ['workspace', 'show', workspace])).body['instances']
  const [{ instance }] = shown as [{ instance: string }]
  return ['--workspace', workspace, '--instance', instance]
}
async function create(tree: ReleaseTree, name: string) {
  const args = ['create-session', '--definition', name, ...(await placeOf(tree))]
  return JSON.parse((await tree.cli(args)).stdout) as {
    outcome: string
    body?: Record<string, unknown>
  }
}
async function made(tree: ReleaseTree, name: string): Promise<string> {
  const answer = await create(tree, name)
  expect(answer.outcome, JSON.stringify(answer)).toBe('succeeded')
  return String(answer.body?.['session'])
}
const reads = (path: string) => [files('read', { path })]
const ended = (tree: ReleaseTree, session: string, wanted: number) =>
  pollUntil(
    `run ${String(wanted)} to end`,
    () => historyOf(tree, session),
    seen => seen.filter(entry => entry.kind === 'run.terminal').length >= wanted,
  )

it(
  'the check an agent names stands for that agent alone; without it that agent does not start, and a run that loses it stops',
  { timeout: 360_000 },
  async () => {
    await inWorkspace(async (ask, tree) => {
      const tenant = await tenantOf(tree)
      let during: (() => Promise<unknown>) | undefined
      let calls = 0
      const builtins = tree.scope.get('loopExtensionBuiltins') as BuiltinExtensions
      builtins.register('gate', async () => {
        calls += 1
        await during?.()
        return {
          kind: 'output',
          value: during
            ? { kind: 'observed' }
            : { kind: 'veto', reason: 'the gate of the packer says no' },
        }
      })
      await tenant.publish(GATE)
      await publish(ask, 'packer', [named('gate')])
      await publish(ask, 'plain', [])
      await publish(ask, 'sparing', [named('not-held', true)])
      await publish(ask, 'wanting', [named('not-held')])
      const send = planner(tree)

      // Two agents side by side: the same action, and only the one that names the check is stopped.
      const packer = await made(tree, 'packer')
      const plain = await made(tree, 'plain')
      expect(await send(packer, reads('a.txt'))).toContain('the gate of the packer says no')
      expect(calls).toBe(1)
      expect(await send(plain, reads('a.txt'))).not.toContain('the gate of the packer says no')
      expect(await ask(reads('a.txt'))).not.toContain('the gate of the packer says no')
      expect(calls).toBe(1)

      // One that is not held: the agent that can spare it starts, the one that cannot does not.
      await made(tree, 'sparing')
      const wanting = await create(tree, 'wanting')
      expect(wanting.outcome).toBe('invalid')
      expect(JSON.stringify(wanting)).toMatch(/not-held.*does not hold/u)

      // Lost in the middle of a run: the run stops at the next place the check stands, and says which.
      during = async () => {
        during = async () => undefined
        expect(await tenant.setEnabled('gate', false)).toMatchObject({ kind: 'changed' })
      }
      await cliOk(tree, [
        'send-input',
        '--session',
        packer,
        '--text',
        plan(reads('a.txt'), reads('b.txt')),
      ])
      const stopped = (await ended(tree, packer, 2)).findLast(({ kind }) => kind === 'run.terminal')
      expect(JSON.stringify(stopped)).toMatch(/gate.*disabled/u)
      expect(calls).toBe(2)

      // Disabled: no session is made with it, and the one there is starts no run; the other agent goes on.
      during = undefined
      const refused = await create(tree, 'packer')
      expect(refused.outcome).toBe('invalid')
      expect(JSON.stringify(refused)).toMatch(/gate.*disabled/u)
      await cliOk(tree, ['send-input', '--session', packer, '--text', 'still there?'])
      await new Promise(resolve => setTimeout(resolve, 3000))
      expect(JSON.stringify(await cliOk(tree, ['read-pending', '--session', packer]))).toContain(
        'still there?',
      )
      await send(plain, reads('a.txt'))
    })
  },
)

it(
  'a check that runs a program waits for the person to open it on the page of the agent, and runs for that agent alone once opened',
  { timeout: 360_000 },
  async () => {
    await inWorkspace(async (ask, tree) => {
      const tenant = await tenantOf(tree)
      await tenant.publish(SCRIPT, { 'veto.mjs': VETO_SCRIPT })
      await publish(ask, 'careful', [named('script')])
      await publish(ask, 'plain', [])
      const closed = await create(tree, 'careful')
      expect(closed.outcome).toBe('invalid')
      expect(JSON.stringify(closed)).toMatch(/script.*nobody opened/u)

      const face = faceOf(tree)
      const item = {
        ...tenant.access,
        owner: { kind: 'asset' as const, category: 'AgentDefinition', name: 'careful' },
        item: programItemOf('script'),
      }
      const described = await face.describe(item)
      if (described.kind !== 'described') throw new Error(JSON.stringify(described))
      const written = await face.set({
        ...item,
        operation: 'open-script',
        expectedRevision: described.item.revision,
        value: { kind: 'ordinary', value: true },
      })
      expect(written).toMatchObject({ kind: 'written' })

      const send = planner(tree)
      const careful = await made(tree, 'careful')
      expect(await send(careful, reads('a.txt'))).toContain('the script says no')
      expect(await send(await made(tree, 'plain'), reads('a.txt'))).not.toContain(
        'the script says no',
      )
    })
  },
)
