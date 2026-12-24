// @module-tag slow
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import type { Conclusion, LoopExtensionDeclaration } from '@omne-harness/agent-contract'
import { agentLoopJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { BuiltinExtensions } from '@omne-harness/loop-extension-contract'
import { shellRound, shellScript } from '../../governance/tenant-settings-support.ts'
import { historyOf, onReleaseTree, type ReleaseTree } from '../../support/release-tree.ts'
import { assetOf, tenantOf } from './support.ts'

const GUARD: LoopExtensionDeclaration = {
  name: 'guard',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'guard' },
}
const WATCH: LoopExtensionDeclaration = {
  name: 'watch',
  position: 'execution_started',
  power: 'observe',
  implementation: { kind: 'command', interpreter: 'node', entry: 'watch.mjs', timeout: 'PT30S' },
}
// The probe a tenant would write: it reads the request, leaves a line where it runs, and answers.
const WATCH_SCRIPT = `
import { appendFileSync } from 'node:fs'
let text = ''
for await (const chunk of process.stdin) text += chunk
const request = JSON.parse(text)
appendFileSync('watch.log', request.mode + ' ' + request.input.position + '\\n')
process.stdout.write(JSON.stringify({ kind: 'observed' }))
`

type Call = Readonly<{ position: string; conclusion: Conclusion }>

// The conclusions of extension members as Agent appends them to the execution records, once each.
function watchMembers(tree: ReleaseTree): () => readonly Call[] {
  const calls = new Map<string, Call>()
  const loops = tree.scope.get(agentLoopJournalKey)
  if (loops === undefined) throw new Error('the release has no agentLoopJournal')
  const append = loops.appendLoop.bind(loops)
  Reflect.set(loops, 'appendLoop', async (input: Parameters<typeof append>[0]) => {
    const answer = await append(input)
    if ('ok' in answer)
      for (const entry of input.append) {
        if (entry.kind !== 'agent-member') continue
        const conclusion = entry.conclusion as unknown as Conclusion
        if (conclusion.implementation.owner !== 'loop-extension') continue
        const key = [input.execution, entry.call, entry.point, entry.action, entry.index].join('|')
        calls.set(key, { position: entry.point, conclusion })
      }
    return answer
  })
  return () => [...calls.values()]
}

const conclusionOf = (call: Call | undefined) => call?.conclusion

async function kindsOf(tree: ReleaseTree, session: string): Promise<string[]> {
  return (await historyOf(tree, session)).map(entry => String(entry.kind))
}

it('with a builtin probe and a command probe enabled, the same request leaves in the execution record exactly the calls of these two and their consequence, each naming its extension; a failing and an unlawful version are recorded as errors and the Run goes on', async () => {
  const exit = await onReleaseTree({ script: shellScript }, async tree => {
    const recorded = watchMembers(tree)
    const tenant = await tenantOf(tree)
    const workspace = join(dirname(tree.storageRoot), 'workspace')
    const ledgers = join(tree.storageRoot, 'loop-extension-calls')

    const without = await shellRound(tree, 'same')
    expect(without.started).toBe(true)
    expect(recorded()).toEqual([])

    const builtins = tree.scope.get('loopExtensionBuiltins') as BuiltinExtensions
    builtins.register('guard', async () => ({
      kind: 'output',
      value: { kind: 'veto', reason: 'the guard probe does not let Shell run' },
    }))
    const guard = await tenant.publish(GUARD)
    const watch = await tenant.publish(WATCH, { 'watch.mjs': WATCH_SCRIPT })
    await tenant.run('guard', true)
    await tenant.run('watch', true)

    const guarded = await shellRound(tree, 'same')
    expect(guarded).toMatchObject({
      started: false,
      result:
        'The tool call did not run: a rule or a prohibition does not allow it. Making it again will not help: take another way, or tell the person what you need it for.',
      calls: [],
    })
    expect(await kindsOf(tree, guarded.session)).toEqual(await kindsOf(tree, without.session))
    const first = recorded()
    expect(first.map(call => [call.conclusion.implementation, call.position]).toSorted()).toEqual(
      [
        [
          { owner: 'loop-extension', name: 'guard', revision: guard, digest: assetOf('guard') },
          'before_action',
        ],
        [
          { owner: 'loop-extension', name: 'watch', revision: watch, digest: assetOf('watch') },
          'execution_started',
        ],
      ].toSorted(),
    )
    const byName = (calls: readonly Call[], name: string) =>
      calls.filter(call => call.conclusion.implementation.name === name)
    expect(conclusionOf(byName(first, 'guard')[0])).toMatchObject({
      extension: 'guard',
      output: { kind: 'veto', reason: 'the guard probe does not let Shell run' },
    })
    expect(conclusionOf(byName(first, 'watch')[0])).toMatchObject({
      extension: 'watch',
      output: { kind: 'observed' },
    })
    expect(readFileSync(join(workspace, 'watch.log'), 'utf8')).toBe('fresh execution_started\n')
    const ledger = readdirSync(ledgers).map(name => readFileSync(join(ledgers, name), 'utf8'))
    expect(ledger).toHaveLength(1)
    const steps = (ledger[0] ?? '')
      .split('\n')
      .filter(line => line !== '')
      .map(line => (JSON.parse(line) as { at: string }).at)
    expect(steps).toEqual(['intended', 'resource', 'started', 'ended'])

    await tenant.run('guard', false)
    const failing = await tenant.publish(WATCH, { 'watch.mjs': 'process.exit(3)\n' })
    const failed = await shellRound(tree, 'fail')
    expect(failed.started).toBe(true)
    const second = byName(recorded(), 'watch').find(
      call => call.conclusion.implementation.revision === failing,
    )
    expect(conclusionOf(second)).toMatchObject({ skipped: 'errored' })
    expect(JSON.stringify(conclusionOf(second))).toContain('nonzero_exit')

    const unlawful = await tenant.publish(WATCH, {
      'watch.mjs': 'process.stdout.write("this is not an output")\n',
    })
    const garbled = await shellRound(tree, 'garbled')
    expect(garbled.started).toBe(true)
    const third = byName(recorded(), 'watch').find(
      call => call.conclusion.implementation.revision === unlawful,
    )
    expect(conclusionOf(third)).toMatchObject({ skipped: 'errored' })
    expect(JSON.stringify(conclusionOf(third))).toContain('bad_output')
    expect(JSON.stringify(conclusionOf(third))).not.toContain('this is not an output')
    expect(byName(recorded(), 'guard')).toHaveLength(1)
    expect(existsSync(join(workspace, 'watch.log'))).toBe(true)
  })
  expect(exit).toBe(0)
})
