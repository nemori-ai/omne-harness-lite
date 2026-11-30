import { Context, type Fiber } from '@deepseek-ai/cordis'
import type { Scope } from '@omne-harness/dynamis'
import { describe, expect, it } from 'vitest'
import { keymapOf, tenantScope, type PersonKeys } from '@omne-harness/shell-contract'
import { ReferenceShell, startShellOf } from '@omne-harness/shell-contract/testing'

const POINT = 'shell.keymap'
const ALICE = '{"organization":"org_1","account":"acc_alice"}'
const BOB = '{"organization":"org_1","account":"acc_bob"}'
const alice = tenantScope(ALICE)

class Showing extends ReferenceShell {
  show(tenant: string | undefined): void {
    this.tenant = tenant
    this.rescope()
  }
}

const ACTIONS = [
  { id: 'session.stop', keys: [{ chord: 'Mod+.', layer: 'global' as const }] },
  { id: 'session.new', keys: [{ chord: 'Mod+N', layer: 'global' as const }] },
  { id: 'weather.refresh', keys: [{ chord: 'Mod+Shift+W', layer: 'page' as const }] },
]

type Put = readonly [action: string, item: object, scope?: Scope]

/** Puts keys as a plugin's data member does: each with its content for a digest. */
function place(root: Context, name: string, ...puts: readonly Put[]): Fiber {
  return root.plugin({
    name,
    inject: ['dynamis'],
    apply: (ctx: Context) =>
      void ctx.dynamis.put(
        puts.map(([key, item, scope = alice]) => ({
          point: POINT,
          key,
          id: '',
          scope,
          rank: 0,
          digest: JSON.stringify(item),
          item,
        })),
      ),
  })
}

function person(changes: Readonly<Record<string, string | null>>): PersonKeys {
  return { changes: () => changes, subscribe: () => () => undefined }
}

async function world() {
  const started = await startShellOf(Showing)
  started.shell.show(ALICE)
  return started
}

const chords = (shell: Showing) =>
  Object.fromEntries(keymapOf(ACTIONS, shell.keyChanges()).map(row => [row.action, row.chord]))

describe('the keys of an action come in three layers (FE-I74)', () => {
  it('a plugin that gives one action its keys changes that action and no other', async () => {
    const { root, shell } = await world()
    await place(root, 'weather', ['weather.refresh', { keys: 'Mod+Shift+U' }])
    expect(chords(shell)).toEqual({
      'session.stop': 'Mod+.',
      'session.new': 'Mod+N',
      'weather.refresh': 'Mod+Shift+U',
    })
    shell.show(BOB)
    expect(chords(shell)['weather.refresh']).toBe('Mod+Shift+W')
  })

  it('the keys the person changed stay above the keys a plugin puts afterwards', async () => {
    const { root, shell } = await world()
    root.plugin({
      name: 'bindings',
      inject: ['shell'],
      apply: (ctx: Context) =>
        void ctx.shell.personKeys(person({ 'session.stop': 'Mod+Shift+S', 'session.new': null })),
    })
    await place(
      root,
      'extras',
      ['session.stop', { keys: 'Mod+Shift+J' }],
      ['weather.refresh', { keys: 'Mod+Shift+U' }],
    )
    expect(chords(shell)).toEqual({
      'session.stop': 'Mod+Shift+S',
      'weather.refresh': 'Mod+Shift+U',
    })
  })

  it('the person keys leave with the module that gave them, and the plugin keys show again', async () => {
    const { root, shell } = await world()
    const bindings = root.plugin({
      name: 'bindings',
      inject: ['shell'],
      apply: (ctx: Context) => void ctx.shell.personKeys(person({ 'session.stop': 'Mod+Shift+S' })),
    })
    await place(root, 'extras', ['session.stop', { keys: 'Mod+Shift+J' }])
    expect(chords(shell)['session.stop']).toBe('Mod+Shift+S')
    await bindings.dispose()
    expect(chords(shell)['session.stop']).toBe('Mod+Shift+J')
  })

  it('an item the rules refuse does not count, and the action keeps its own keys', async () => {
    const { root, shell } = await world()
    await place(
      root,
      'bad',
      ['session.stop', { keys: 'Mod+Q' }],
      ['session.new', { keys: '' }],
      ['weather.refresh', { keys: 'x'.repeat(41) }],
    )
    expect(chords(shell)).toEqual({
      'session.stop': 'Mod+.',
      'session.new': 'Mod+N',
      'weather.refresh': 'Mod+Shift+W',
    })
    expect(shell.changes().refused.map(out => [out.key, out.reason])).toEqual([
      ['session.new', 'the keys are empty'],
      ['session.stop', 'the keys are a key of the system or of editing'],
      ['weather.refresh', 'the keys are longer than 40 characters'],
    ])
  })

  it('two plugins giving one action different keys at one scope are a conflict, and neither counts', async () => {
    const { root, shell } = await world()
    await place(root, 'one', ['session.stop', { keys: 'Mod+Shift+J' }])
    await place(root, 'two', ['session.stop', { keys: 'Mod+Shift+K' }])
    expect(chords(shell)['session.stop']).toBe('Mod+.')
    expect(shell.changes().conflicts.map(conflict => conflict.key)).toContain('session.stop')
  })
})
