// @vitest-environment happy-dom
import type { FileSource } from '@omne-harness/file-view-contract'
import { describe, expect, it } from 'vitest'
import { rootsOf } from '../src/model/file-tree.ts'
import { fakeFiles, place, settle, tenant, versionOf } from './fixtures/fake-files.ts'
import { openerOf } from './fixtures/opener.ts'

const CART = 'src/cart.ts'

async function opened() {
  const fake = fakeFiles({ [CART]: 'a\n' })
  const shown: FileSource[] = []
  const begun: unknown[] = []
  const follows: {
    version: string
    begun: number
    say: (words: string | null) => void
    isStopped: boolean
  }[] = []
  const { open, pass } = openerOf(fake, {
    place: () => ({
      here:
        () =>
        ({ source }) => (shown.push(source), 'opened'),
    }),
    hearing(from, file, isLate) {
      const mine = begun.push([from.session, file.at.instance, file.path, isLate])
      return {
        saved(version, say) {
          const follow = { version, begun: mine, say, isStopped: false }
          follows.push(follow)
          return () => void (follow.isStopped = true)
        },
      }
    },
  })
  const [root] = rootsOf(tenant, [place()])
  const goTo = async () => {
    await open(root!, CART, false)
    return tabOf(shown.at(-1)!)
  }
  const tab = await goTo()
  return { fake, begun, follows, tab, goTo, pass }
}

/** A tab as whoever draws files has it: it goes with its file, and is folded and unfolded. */
function tabOf(first: FileSource) {
  let source = first
  let stop: () => void = () => undefined
  const access = () => {
    const now = source.facts().access
    if (now.kind !== 'writable') throw new Error(now.reason)
    return now
  }
  const unfold = async () => {
    stop = source.watch(news => {
      if (news.kind !== 'moved') return
      stop()
      source = news.to
      void unfold()
    })
    await settle()
  }
  const id = () => `${access().newSave()}/1`
  return {
    unfold,
    fold: () => stop(),
    remark: () => source.facts().remark,
    identity: () => source.identity,
    outcomeOf: (of: string) => access().outcomeOf(of),
    id,
    save: (content: string, as = id()) =>
      access().save({ id: as, content, expected: source.facts().version }),
  }
}

const NEXT = 'agent 下一步会知道'

describe('what stands beside a saved file of when the agent will know', () => {
  it('is said from the save on, of the version that was saved, and goes once the agent knows', async () => {
    const { begun, follows, tab } = await opened()
    await tab.unfold()
    await tab.save('mine\n')
    expect(begun).toEqual([['ses_a', 'wsi_1', CART, false]])
    expect(follows.map(({ version }) => version)).toEqual([versionOf('mine\n')])
    follows[0]!.say(NEXT)
    expect(tab.remark()).toBe(NEXT)
    follows[0]!.say(null)
    expect(tab.remark()).toBeUndefined()
    await tab.save('mine again\n')
    expect(follows.map(({ version, isStopped }) => [version, isStopped])).toEqual([
      [versionOf('mine\n'), true],
      [versionOf('mine again\n'), false],
    ])
  })

  it('is not asked for when nothing was written', async () => {
    const { fake, follows, tab, pass } = await opened()
    await tab.unfold()
    fake.write(CART, 'theirs\n')
    const saving = tab.save('mine\n')
    await settle()
    pass()
    expect(await saving).toMatchObject({ kind: 'conflict' })
    expect(follows).toEqual([])
  })

  it('is said too of a save whose answer was lost, once that is asked about; from the save on', async () => {
    const { fake, begun, follows, tab } = await opened()
    await tab.unfold()
    fake.writing.lose = 'answer'
    const id = tab.id()
    expect(await tab.save('mine\n', id)).toEqual({ kind: 'unknown' })
    expect(follows).toEqual([])
    expect(await tab.outcomeOf(id)).toMatchObject({ kind: 'saved' })
    expect(begun).toEqual([['ses_a', 'wsi_1', CART, false]])
    expect(follows.map(each => [each.version, each.begun])).toEqual([[versionOf('mine\n'), 1]])
  })

  it('is said of one made before the file was opened, of which it is not known when that was', async () => {
    const { fake, begun, follows, goTo, tab } = await opened()
    await tab.unfold()
    fake.writing.lose = 'answer'
    const id = tab.id()
    await tab.save('mine\n', id)
    tab.fold()
    const next = await goTo()
    await next.unfold()
    expect(await next.outcomeOf(id)).toMatchObject({ kind: 'saved' })
    expect(begun.at(-1)).toEqual(['ses_a', 'wsi_1', CART, true])
    expect(follows).toHaveLength(1)
  })

  it('goes on being said where the file went to since, of what was saved under the old name', async () => {
    const { fake, begun, follows, tab } = await opened()
    await tab.unfold()
    await tab.save('mine\n')
    follows[0]!.say(NEXT)
    fake.write('lib/cart.ts', 'mine\n')
    fake.remove(CART)
    fake.record('person', { kind: 'moved', from: CART, path: 'lib/cart.ts' })
    await settle()
    await settle()
    expect(tab.identity()).toContain('lib/cart.ts')
    expect(follows.map(({ isStopped }) => isStopped)).toEqual([true, false])
    expect([begun.length, follows[1]!.version]).toEqual([1, versionOf('mine\n')])
    follows[1]!.say(NEXT)
    expect(tab.remark()).toBe(NEXT)
  })

  it('is followed while somebody looks, and again when they look again', async () => {
    const { follows, tab } = await opened()
    await tab.unfold()
    await tab.save('mine\n')
    follows[0]!.say(NEXT)
    tab.fold()
    expect([follows[0]!.isStopped, tab.remark()]).toEqual([true, undefined])
    await tab.unfold()
    expect(follows).toHaveLength(2)
    follows[1]!.say(NEXT)
    expect(tab.remark()).toBe(NEXT)
  })

  it('leaves nobody listening when the tab was closed while it was being saved', async () => {
    const { follows, tab } = await opened()
    await tab.unfold()
    const saving = tab.save('mine\n')
    tab.fold()
    expect(await saving).toMatchObject({ kind: 'saved' })
    expect(follows.filter(({ isStopped }) => !isStopped)).toEqual([])
    await tab.unfold()
    expect(follows.map(({ isStopped }) => isStopped)).toEqual([false])
  })
})
