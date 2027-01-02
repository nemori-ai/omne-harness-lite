import { describe, expect, it } from 'vitest'
import { commandGatesOf } from '@omne-harness/tool-contract'
import { loadProductionRelease } from '../../src/entry/tool-release.ts'
import { releasedGatesOf } from '../../src/entry/tool-permission-release.ts'
import { RELEASE_UNGATED } from '../../src/entry/tool-release-manifest.ts'
import { releaseCatalog } from '../rows/authorization/release-catalog.ts'

const release = await loadProductionRelease()
if (release.kind !== 'trusted') throw new Error('Production release unavailable')

// The gate table of the release, written out: id, default, and the commands under it.
const EXPECTED: Readonly<
  Record<string, readonly (readonly [string, string, readonly string[]])[]>
> = {
  Shell: [
    ['read', 'auto', ['help', 'info']],
    ['run', 'auto', ['create_session', 'execute', 'close_session']],
    ['network', 'ask', ['execute']],
    ['host', 'ask', ['create_session', 'execute', 'close_session']],
  ],
  Files: [
    ['read', 'auto', ['help', 'read', 'open', 'list', 'find', 'info', 'preview', 'publish']],
    ['write', 'ask', ['write', 'save', 'edit', 'patch', 'move', 'copy', 'delete', 'mkdir']],
  ],
  Tools: [
    ['discover', 'auto', ['help', 'search', 'inspect', 'read_result']],
    ['forward', 'auto', ['execute']],
  ],
  TodoItems: [['invoke', 'auto', ['help', 'add', 'remove', 'mark_complete', 'list']]],
  BkgToolCalls: [['invoke', 'auto', ['help', 'list', 'output', 'terminate']]],
  Ask: [],
  Web: [
    ['read', 'auto', ['help']],
    ['fetch', 'ask', ['search', 'fetch']],
  ],
  Skills: [['invoke', 'auto', ['help', 'search', 'read', 'list', 'read_file']]],
  Calendar: [['invoke', 'auto', ['help', 'day', 'count', 'shift', 'next', 'nth']]],
  Schedules: [
    ['read', 'auto', ['help', 'preview', 'list', 'show', 'history', 'recover', 'features']],
    ['draft', 'auto', ['draft', 'revise', 'discard']],
    [
      'activate',
      'auto',
      ['create', 'update', 'replace', 'promote', 'pause', 'resume', 'stop', 'subscribe'],
    ],
  ],
  Jobs: [
    ['read', 'auto', ['help', 'list', 'show']],
    ['start', 'auto', ['start']],
    ['cancel', 'auto', ['cancel']],
  ],
  DRB: [
    ['release', 'ask', ['release']],
    ['delete', 'ask', ['delete']],
  ],
  Notifications: [
    ['read', 'auto', ['help', 'sent', 'inbox', 'read', 'sources', 'subscriptions']],
    ['triage', 'auto', ['done', 'dismiss', 'restore', 'unsubscribe', 'snooze']],
    ['send', 'ask', ['send']],
    ['subscribe', 'auto', ['subscribe', 'strategy']],
  ],
  Canvas: [
    ['read', 'auto', ['help', 'look', 'away', 'kinds']],
    ['arrange', 'auto', ['place', 'arrange', 'take', 'pile', 'scatter']],
    ['lock', 'deny', ['lock', 'unlock']],
  ],
  Sessions: [['invoke', 'auto', ['help', 'list', 'search', 'show', 'read']]],
  Usage: [['invoke', 'auto', ['help', 'query', 'records']]],
  Agents: [
    ['read', 'auto', ['help', 'targets', 'show', 'list']],
    ['dispatch', 'auto', ['dispatch', 'withdraw']],
    ['message', 'auto', ['message']],
    ['report', 'auto', ['report']],
  ],
  DynamicWorkflow: [
    ['read', 'auto', ['help']],
    ['run', 'auto', ['run', 'stop']],
  ],
  Models: [
    ['read', 'auto', ['help', 'providers', 'search', 'inspect']],
    ['call', 'ask', ['generate', 'chat', 'decide', 'embed', 'rerank']],
  ],
  Goal: [
    ['read', 'auto', ['help', 'show', 'brief']],
    ['propose', 'auto', ['propose']],
    ['track', 'auto', ['track']],
    ['submit', 'auto', ['submit']],
  ],
  IM: [
    ['start', 'ask', ['send']],
    ['follow', 'ask', ['follow']],
    ['reply', 'ask', ['reply']],
    ['draft', 'ask', ['propose']],
    ['give', 'ask', ['give']],
    ['check', 'ask', ['look']],
    ['look', 'auto', ['help', 'people', 'read']],
  ],
  LongRun: [
    ['open', 'ask', ['open']],
    ['write', 'auto', ['record', 'done', 'wait']],
    ['read', 'auto', ['help', 'show']],
  ],
  Office: [
    ['look', 'auto', ['help', 'render']],
    ['recalc', 'ask', ['recalc']],
  ],
  SwitchWorkspace: [['invoke', 'ask', []]],
  Workspace: [
    ['read', 'auto', ['help']],
    ['convention', 'ask', ['convention set', 'convention clear']],
  ],
  IsolatedCopies: [
    ['read', 'auto', ['help', 'status', 'show']],
    ['landing', 'auto', ['put_off', 'land_unchecked']],
    ['undo', 'auto', ['undo', 'redo']],
    ['copy', 'auto', ['go_back', 'discard', 'bring_back']],
  ],
  Loops: [
    ['read', 'auto', ['help', 'list', 'show', 'current']],
    ['select', 'auto', ['use', 'clear']],
  ],
  OmneExtensionPoints: [['read', 'auto', ['help', 'tree', 'find', 'show', 'changes']]],
  OmneExtensions: [
    ['read', 'auto', ['help', 'categories', 'list', 'show', 'impact', 'result', 'settings']],
    ['change', 'auto', ['publish', 'enable', 'disable', 'remove']],
    ['run-code', 'auto', ['publish', 'install', 'enable']],
    ['connect-source', 'ask', ['publish', 'enable']],
    ['change-let-through', 'ask', ['publish', 'enable']],
    ['export', 'auto', ['export']],
    ['configure', 'ask', ['configure']],
    ['clear-data', 'ask', ['clear-data']],
  ],
  Browser: [
    ['view', 'auto', ['find', 'read', 'shot', 'tabs', 'help']],
    ['network', 'ask', ['open']],
    ['act', 'ask', ['act', 'signin']],
  ],
  Computer: [
    ['list', 'auto', ['apps', 'done', 'handoff', 'help']],
    ['careful', 'ask', ['open', 'find', 'read', 'shot', 'act']],
    ['web', 'ask', ['open', 'find', 'read', 'shot', 'act']],
    ['use', 'ask', ['open', 'find', 'read', 'shot', 'act']],
  ],
  Screen: [
    ['read', 'auto', ['help']],
    ['observe', 'ask', ['screens', 'capture']],
  ],
  Code: [['run', 'auto', ['execute', 'help']]],
  AppView: [
    ['invoke', 'auto', ['look']],
    ['inspect', 'auto', ['inspect']],
    ['shot', 'auto', ['shot']],
    ['act', 'auto', ['act']],
  ],
}
const sorted = (names: readonly string[]) => [...names].sort()

describe('the gates of the release tools', () => {
  it('releases exactly the gate table above, each gate with its default and its commands', () => {
    expect(release.manifest.entries.map(entry => entry.asset.name).sort()).toEqual(
      Object.keys(EXPECTED).sort(),
    )
    for (const entry of release.manifest.entries) {
      const released = entry.gates.map(gate => [gate.id, gate.default, sorted(gate.commands)])
      const expected = EXPECTED[entry.asset.name]!.map(([id, pick, commands]) => [
        id,
        pick,
        sorted(commands),
      ])
      expect([entry.asset.name, released]).toEqual([entry.asset.name, expected])
    }
  })

  it('puts every command under exactly one gate, or under each its arguments choose among, or leaves it ungated only where the release names it', async () => {
    expect(RELEASE_UNGATED).toEqual({
      Ask: ['ask', 'form'],
      Browser: ['handoff'],
      DRB: [
        'show',
        'do',
        'find',
        'create',
        'use',
        'leave',
        'adjust',
        'subscribe',
        'unsubscribe',
        'handoff',
        'note',
        'history',
        'impact',
        'derive',
        'help',
      ],
      IM: ['ask', 'done'],
    })
    const catalog = releaseCatalog(release)
    for (const entry of release.manifest.entries) {
      const inspected = await catalog.inspect({ name: entry.asset.name } as never)
      if (!('ok' in inspected) || inspected.ok.kind !== 'available') throw new Error('catalog')
      const { definition } = inspected.ok
      if (definition.kind !== 'commands') {
        // A function is one action: it stands under the one gate of its tool, which names no command.
        expect(releasedGatesOf(definition, [])).toEqual(entry.gates)
        expect([entry.asset.name, entry.gates.map(gate => gate.commands)]).toEqual([
          entry.asset.name,
          [[]],
        ])
        continue
      }
      const named = RELEASE_UNGATED[entry.asset.name] ?? []
      const gated = entry.gates.flatMap(gate => gate.commands)
      const under = (name: string) => {
        return commandGatesOf(definition, name, named).length
      }
      for (const name of new Set(gated))
        expect([name, gated.filter(each => each === name).length]).toEqual([name, under(name)])
      expect(sorted([...new Set(gated), ...named])).toEqual(
        sorted(definition.commands.map(c => c.name)),
      )
      for (const name of named)
        expect(definition.commands.find(c => c.name === name)?.release).toEqual({ gate: null })
      expect(releasedGatesOf(definition, named)).toEqual(entry.gates)
      // A tool with several gates names the gate of every command: a new command never lands silently.
      if ((definition.gates?.length ?? 0) > 1)
        expect(
          definition.commands.filter(command => command.release === undefined).map(c => c.name),
        ).toEqual([])
    }
  })
})
