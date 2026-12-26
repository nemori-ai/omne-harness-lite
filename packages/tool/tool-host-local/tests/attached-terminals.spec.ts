import { describe, expect, it } from 'vitest'
import type { FilesScope } from '@omne-harness/execution-environment-contract'
import type { ToolCallRoot } from '@omne-harness/tool-contract'
import { testingWorkspace } from '@omne-harness/tool-contract/testing'
import { attachedTerminals } from '../src/attached-terminals.ts'

const id = testingWorkspace('wsp_00000000000000000000000001')
const root = (instance: string, path: string, top = path): ToolCallRoot => ({
  path,
  workspace: { id, instance, root: top },
})
const shop = root('shop', '/w')
const inner = root('inner', '/w/inner')
const docs = root('docs', '/docs')
const page: ToolCallRoot = { path: '/page', workspace: null }
const REF = { id: 't', generation: '1' }
const ANYWHERE: FilesScope = {}

/** A terminal opened in a directory while these were attached, as a later call with those finds it. */
function later(
  startedIn: string,
  before: readonly ToolCallRoot[],
  now: readonly ToolCallRoot[],
  scope: FilesScope | undefined = ANYWHERE,
) {
  const { openedWith } = attachedTerminals(before, scope)
  const terminals = attachedTerminals(now, scope)
  terminals.attached({ terminal: REF, startedIn, observedCwd: '/', ...openedWith })
  return { isLost: terminals.isLost(REF), takes: terminals.takesCommands(REF) }
}
const TAKES = { isLost: false, takes: true }
const LOST = { isLost: true, takes: false }

describe('a terminal opened by an earlier call', () => {
  it.each([
    ['the same workspace is attached', '/w/src', [shop], [shop], TAKES],
    ['it is attached and not the main one', '/w/src', [shop, docs], [docs, shop], TAKES],
    ['another part of it is attached', '/w/a', [shop], [root('shop', '/w/b', '/w')], TAKES],
    ['it is attached no more', '/w/src', [shop, docs], [docs], LOST],
    ['nothing is attached any more', '/w/src', [shop], [], LOST],
    ['the one inside it is gone, the outer is there', '/w/inner/a', [shop, inner], [shop], LOST],
    ['it was opened in no workspace', '/x', [shop], [docs], TAKES],
    ['no workspace was attached then', '/x', [], [docs], TAKES],
    ['what was attached then is no workspace', '/page/a', [page], [], TAKES],
  ] as const)('takes commands by whether %s', (_, startedIn, before, now, expected) => {
    expect(later(startedIn, before, now)).toEqual(expected)
  })

  it('takes none where the call may not write, though its workspace is attached', () => {
    const except = { write: [{ root: '/w', below: 'deepest' }] } as const
    const refused = { isLost: false, takes: false }
    expect(later('/w/src', [shop], [shop], { except })).toEqual(refused)
    expect(later('/w/src', [shop], [shop], { write: '/docs' })).toEqual(refused)
    expect(later('/w/src', [shop], [shop], undefined)).toEqual(TAKES)
  })

  it('takes none when what was kept with it cannot be read', () => {
    for (const openedWith of ['{', '{}', '[1]', '[{"workspace":{"instance":"a"}}]']) {
      const terminals = attachedTerminals([shop], ANYWHERE)
      terminals.attached({ terminal: REF, startedIn: '/w', observedCwd: '/w', openedWith })
      expect(terminals.takesCommands(REF), openedWith).toBe(false)
    }
  })

  it('takes them from the call that opened it, which attaches it to nothing', () => {
    expect(attachedTerminals([shop], { write: '/docs' }).takesCommands(REF)).toBe(true)
  })
})
