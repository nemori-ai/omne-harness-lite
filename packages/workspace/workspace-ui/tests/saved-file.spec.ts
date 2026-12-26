// @vitest-environment happy-dom
import type { FileSource, SourceAccess, SourceNews } from '@omne-harness/file-view-contract'
import { describe, expect, it } from 'vitest'
import type { ElsewhereAsk } from '../src/model/elsewhere-ask.ts'
import { rootsOf } from '../src/model/file-tree.ts'
import { fakeFiles, place, settle, tenant, versionOf } from './fixtures/fake-files.ts'
import { openerOf } from './fixtures/opener.ts'

const CART = 'src/cart.ts'
const other = { at: { tenant, workspace: 'wsp_2', instance: 'wsi_2' }, label: 'docs-site' }
const by = (who: 'person' | 'agent') => ({ kind: 'named', name: who, who })
const touched = (path: string, who: 'person' | 'agent' = 'agent') => ({
  files: [path],
  moved: [],
  by: by(who),
})

async function opened(
  files: Parameters<typeof fakeFiles>[0] = { [CART]: 'a\nb\n' },
  path = CART,
  hearing?: Parameters<typeof openerOf>[1]['hearing'],
) {
  const fake = fakeFiles(files)
  const shown: FileSource[] = []
  const asks: ElsewhereAsk[] = []
  const { open, pass } = openerOf(fake, {
    place: () => ({
      here:
        () =>
        ({ source }) => (shown.push(source), 'opened'),
    }),
    choices: [{ at: { tenant, workspace: 'wsp_1', instance: 'wsi_1' }, label: 'shop' }, other],
    drawBeside: ask => (asks.push(ask), null),
    ...(hearing === undefined ? {} : { hearing }),
  })
  const [root] = rootsOf(tenant, [place()])
  await open(root!, path, false)
  const source = shown[0]!
  const news: SourceNews[] = []
  const stop = source.watch(each => news.push(each))
  await settle()
  news.length = 0
  const access = (): Extract<SourceAccess, { kind: 'writable' }> => {
    const now = source.facts().access
    if (now.kind !== 'writable') throw new Error(now.reason)
    return now
  }
  const save = (content: string, expected = source.facts().version) => {
    const now = access()
    return now.save({ id: `${now.newSave()}/1`, content, expected })
  }
  const tell = async (change?: Parameters<typeof fake.tell>[0]) => {
    fake.tell(change)
    await settle()
  }
  return { fake, source, news, stop, access, save, tell, pass, ask: asks[0]! }
}

describe('a file of a workspace that is saved', () => {
  it('is another version from then on, and its own save is no news of anybody', async () => {
    const { fake, source, news, save, tell } = await opened()
    expect(await save('mine\n')).toEqual({ kind: 'saved', version: versionOf('mine\n') })
    expect(source.facts().version).toBe(versionOf('mine\n'))
    await tell(touched(CART, 'person'))
    expect(news.filter(each => each.kind === 'changed' && each.by !== undefined)).toEqual([])
    fake.write(CART, 'theirs\n')
    await tell(touched(CART, 'person'))
    expect(news.at(-1)).toEqual({ kind: 'changed', by: '你' })
  })

  it('is known as it stands now before a save is told that it met another version', async () => {
    const { fake, source, news, save, pass } = await opened()
    const before = source.facts().version
    fake.write(CART, 'theirs\n')
    const saving = save('mine\n', before)
    await settle()
    pass()
    const met = { kind: 'conflict', version: versionOf('theirs\n') }
    expect(await saving).toEqual(met)
    expect(source.facts().version).toBe(versionOf('theirs\n'))
    expect(news).toEqual([{ kind: 'changed' }])
    const read = await source.read()
    expect(read.kind === 'read' && new TextDecoder().decode(read.bytes)).toBe('theirs\n')
  })

  it('is looked at anew too when the answer that it met another version was lost', async () => {
    const { fake, source, access, pass } = await opened()
    const before = source.facts().version
    fake.write(CART, 'theirs\n')
    fake.writing.lose = 'answer'
    const now = access()
    const id = `${now.newSave()}/1`
    expect(await now.save({ id, content: 'mine\n', expected: before })).toEqual({ kind: 'unknown' })
    const told = now.outcomeOf(id)
    await settle()
    pass()
    expect(await told).toEqual({ kind: 'conflict', version: versionOf('theirs\n') })
    expect(source.facts().version).toBe(versionOf('theirs\n'))
  })

  it('that met another version says what another program wrote into the new content for a moment', async () => {
    const { fake, source, access, pass } = await opened()
    const before = source.facts().version
    fake.write(CART, 'theirs\n')
    fake.writing.met = 'kept-1'
    const now = access()
    const id = `${now.newSave()}/1`
    const met = { kind: 'conflict', version: versionOf('theirs\n'), aside: { id: 'kept-1' } }
    const saving = now.save({ id, content: 'mine\n', expected: before })
    await settle()
    pass()
    expect(await saving).toEqual(met)
    const told = now.outcomeOf(id)
    await settle()
    pass()
    expect(await told).toEqual(met)
  })

  it('says what another program wrote meanwhile when nobody knows what became of it', async () => {
    const { fake, access } = await opened()
    const now = access()
    const id = `${now.newSave()}/1`
    fake.writing.fates.set(id, { kind: 'unknown', overwritten: 'kept-1', leftover: 'left-1' })
    expect(await now.outcomeOf(id)).toEqual({
      kind: 'forgotten',
      aside: { id: 'kept-1' },
      leftover: { id: 'left-1' },
    })
  })

  it('that is not there any more met no version, and is known to be gone', async () => {
    const { fake, source, save } = await opened()
    fake.remove(CART)
    expect(await save('mine\n')).toEqual({ kind: 'conflict', version: '' })
    expect(await source.read()).toEqual({ kind: 'gone' })
  })

  it('gives back what another wrote at that very moment', async () => {
    const { fake, save, access } = await opened()
    fake.writing.race = 'theirs\n'
    const answer = await save('mine\n')
    if (answer.kind !== 'saved' || answer.aside === undefined) throw new Error(answer.kind)
    const read = await access().readAside(answer.aside)
    expect(read.kind === 'read' && new TextDecoder().decode(read.bytes)).toBe('theirs\n')
    expect(await access().readAside({ id: 'none' })).toEqual({ kind: 'gone' })
  })

  it('tells what an earlier change left there apart from what another wrote, also when only the record knows', async () => {
    const { fake, access } = await opened()
    const now = access()
    const id = `${now.newSave()}/1`
    fake.writing.left = 'older\n'
    fake.writing.lose = 'answer'
    const request = { id, content: 'mine\n', expected: versionOf('a\nb\n') }
    expect(await now.save(request)).toEqual({ kind: 'unknown' })
    fake.writing.restart(9_000)
    const leftover = { id: `left-${id}` }
    const version = versionOf('mine\n')
    expect(await now.outcomeOf(id)).toEqual({ kind: 'saved', version, leftover })
    const read = await now.readAside(leftover)
    expect(read.kind === 'read' && new TextDecoder().decode(read.bytes)).toBe('older\n')
  })

  it('tells what became of a save nobody answered, and of one before the service started anew', async () => {
    const { fake, access } = await opened()
    const now = access()
    const id = `${now.newSave()}/1`
    fake.writing.lose = 'answer'
    fake.writing.race = 'theirs\n'
    const request = { id, content: 'mine\n', expected: versionOf('a\nb\n') }
    expect(await now.save(request)).toEqual({ kind: 'unknown' })
    fake.writing.restart(9_000)
    expect(await now.outcomeOf(id)).toMatchObject({ kind: 'saved', aside: { id: `kept-${id}` } })
    fake.writing.restart(9_000, false)
    expect(await now.outcomeOf(id)).toEqual({ kind: 'forgotten' })
    expect(await now.outcomeOf(`${now.newSave()}/1`)).toEqual({ kind: 'never-arrived' })
    fake.offline(true)
    expect(await now.outcomeOf(id)).toEqual({ kind: 'no-word' })
  })

  it.each([
    ['is not that late there', { nowMs: 500 }],
    ['the service knows nothing any more of when it was given', { forgottenMs: 9e15 }],
  ])('goes again under another name where %s, and is asked for by that later', async (_, how) => {
    const { fake, news, access, save, tell } = await opened()
    Object.assign(fake.writing, how)
    const renamed = await save('mine\n')
    if (renamed.kind !== 'renamed') throw new Error(renamed.kind)
    expect(fake.held(CART)).toBe('a\nb\n')
    const id = `${renamed.press}/1`
    const request = { id, content: 'mine\n', expected: versionOf('a\nb\n') }
    expect(await access().save(request)).toMatchObject({ kind: 'saved' })
    expect(await access().outcomeOf(id)).toMatchObject({ kind: 'saved' })
    await tell(touched(CART, 'person'))
    expect(news.filter(each => each.kind === 'changed' && each.by !== undefined)).toEqual([])
  })

  it('cannot be saved any more once the right to is gone, and says so', async () => {
    const { fake, source, save } = await opened()
    fake.writing.refuse = { outcome: 'denied' }
    const reason = '没有写这个工作区的权限'
    expect(await save('mine\n')).toEqual({ kind: 'refused', reason })
    expect(source.facts().access).toEqual({ kind: 'read-only', reason })
  })
})

it('a file that cannot be saved says why as soon as it is open, and can be again', async () => {
  const fake = fakeFiles({ 'a.txt': 'a' })
  const saving = (why: string) => {
    fake.writing.saving = { kind: 'absent', why }
  }
  const shown: FileSource[] = []
  const { open } = openerOf(fake, {
    place: () => ({
      here:
        () =>
        ({ source }) => (shown.push(source), 'opened'),
    }),
  })
  const [root] = rootsOf(tenant, [place()])
  const why = async () => {
    await open(root!, 'a.txt', false)
    const { access } = shown.at(-1)!.facts()
    return access.kind === 'read-only' ? access.reason : null
  }
  const said = []
  for (const each of [
    'platform',
    'file-system',
    'nowhere-to-keep',
    'no-access',
    'too-large',
    'shared',
  ]) {
    saving(each)
    said.push(await why())
  }
  expect(said).toEqual([
    '服务所在的系统上还不能先核内容再写',
    '它所在的磁盘做不到先核内容再写',
    '服务没有地方留住被盖掉的内容',
    '服务没有写它的权限',
    '它超过 4 MB',
    '它还有别的名字（硬链接），存了会断开那个名字',
  ])
  fake.writing.saving = null
  expect(await why()).toBe('服务的版本还不能存')
  const source = shown.at(-1)!
  const stop = source.watch(() => undefined)
  fake.writing.saving = { kind: 'offered' }
  await settle()
  expect(source.facts().access.kind).toBe('writable')
  stop()
})

describe('who changed a file', () => {
  it('is told whichever of the two that tell of it comes first', async () => {
    const { fake, news, tell } = await opened()
    fake.write(CART, 'one\n')
    await tell(touched(CART))
    await tell()
    expect(news).toEqual([{ kind: 'changed', by: 'agent' }])
    fake.write(CART, 'two\n')
    await tell()
    expect(news).toHaveLength(1)
    await tell(touched(CART))
    expect(news.slice(1)).toEqual([{ kind: 'changed', by: 'agent' }])
  })

  it('is not guessed when nobody says it, or when several did', async () => {
    const { fake, news, tell, pass } = await opened()
    fake.write(CART, 'one\n')
    await tell()
    pass()
    await settle()
    expect(news).toEqual([{ kind: 'changed' }])
    fake.write(CART, 'two\n')
    fake.tell(touched(CART))
    fake.tell({ ...touched(CART), by: { kind: 'another-participant' } })
    await settle()
    expect(news.at(-1)).toEqual({ kind: 'changed' })
  })

  it('is of no concern when another file was changed: this one is not even read again', async () => {
    const { fake, tell } = await opened()
    const before = fake.paths('read-file').length
    await tell(touched('src/other.ts'))
    expect(fake.paths('read-file')).toHaveLength(before)
  })
})

it('a file that moved, or whose directory did, tells of the source it is now', async () => {
  const { fake, source, news, tell } = await opened()
  fake.remove(CART)
  fake.write('lib/cart.ts', 'a\nb\n')
  const change = { files: ['src', 'lib'], moved: [{ from: 'src', to: 'lib' }], by: by('agent') }
  await tell(change)
  const [moved] = news
  if (moved?.kind !== 'moved') throw new Error('it did not move')
  expect(moved.to.facts()).toMatchObject({ name: 'cart.ts', origin: 'lib/cart.ts' })
  expect(moved.to.identity).not.toBe(source.identity)
})

it('a file that is gone is answered as gone, though what it held is known here', async () => {
  const { fake, source, tell } = await opened()
  fake.remove(CART)
  await tell(touched(CART))
  expect(await source.read({ from: 0, to: 1 })).toEqual({ kind: 'gone' })
  fake.write(CART, 'a\nb\n')
  await tell(touched(CART))
  expect(source.facts()).not.toHaveProperty('doubt')
  expect((await source.read()).kind).toBe('read')
})

describe('putting it somewhere else', () => {
  it('asks where, beginning with where it was, and gives the source of what was put there', async () => {
    const { fake, source, ask } = await opened()
    const answer = source.saveElsewhere!('mine\n')
    await settle()
    expect(ask.read()).toMatchObject({ path: CART, isSaving: false, said: null })
    expect(ask.read()!.choices.map(({ label }) => label)).toEqual(['shop', 'docs-site'])
    await ask.put()
    expect(ask.read()!.said).toBe('src/cart.ts 已经有了，换个名字')
    ask.change({ path: '../out' })
    await ask.put()
    expect(ask.read()!.said).toBe('写一个这个工作区里的路径')
    ask.change({ path: 'src/cart-2.ts' })
    await ask.put()
    const put = await answer
    if (put.kind !== 'saved') throw new Error(put.kind)
    expect(put.source.facts().origin).toBe('src/cart-2.ts')
    expect([fake.held(CART), fake.held('src/cart-2.ts')]).toEqual(['a\nb\n', 'mine\n'])
    expect(ask.read()).toBeNull()
  })

  it.each([
    ['the clock here is ahead of that of the service', { nowMs: 900 }],
    ['the service knows nothing any more of what was asked before', { forgottenMs: 9e15 }],
  ])('goes there though %s', async (_, how) => {
    const { fake, source, ask } = await opened()
    Object.assign(fake.writing, how)
    const answer = source.saveElsewhere!('mine\n')
    ask.change({ path: 'src/new.ts' })
    await ask.put()
    expect((await answer).kind).toBe('saved')
    expect(fake.held('src/new.ts')).toBe('mine\n')
  })

  it('in another workspace names that workspace', async () => {
    const { source, ask } = await opened()
    const answer = source.saveElsewhere!('mine\n')
    await settle()
    ask.change({ at: other.at, path: 'cart.md' })
    await ask.put()
    const put = await answer
    expect(put.kind === 'saved' && put.source.facts().origin).toBe('docs-site · cart.md')
  })

  it('stays asked when it could not be put there, and is given up by the person', async () => {
    const { fake, source, ask } = await opened()
    const answer = source.saveElsewhere!('mine\n')
    fake.writing.directories = ['src']
    ask.change({ path: 'none/cart.ts' })
    await ask.put()
    expect(ask.read()!.said).toBe('没有 none 这个目录')
    ask.change({ path: 'src/new.ts' })
    fake.writing.lose = 'write'
    await ask.put()
    expect(ask.read()!.said).toBe('没有存上：服务没有收到，再存一次')
    fake.writing.refuse = { outcome: 'limited', body: { what: 'disk' } }
    await ask.put()
    expect(ask.read()!.said).toBe('没有存上：磁盘满了')
    ask.cancel()
    expect(await answer).toEqual({ kind: 'cancelled' })
  })
})

describe('what stands beside a saved file of when the agent will know', () => {
  function heard() {
    const begun: unknown[] = []
    const follows: { say: (words: string | null) => void; isStopped: boolean }[] = []
    const hearing: NonNullable<Parameters<typeof openerOf>[1]['hearing']> = (from, file) => {
      begun.push([from.session, file.at.instance, file.path])
      return {
        saved(say) {
          const follow = { say, isStopped: false }
          follows.push(follow)
          return () => (follow.isStopped = true)
        },
      }
    }
    return { begun, follows, hearing }
  }

  it('is said from the save on and goes once the agent knows, without the file being another version', async () => {
    const { begun, follows, hearing } = heard()
    const { source, news, save, stop } = await opened(undefined, undefined, hearing)
    await save('mine\n')
    expect(begun).toEqual([['ses_a', 'wsi_1', CART]])
    news.length = 0
    const { version } = source.facts()
    follows[0]!.say('agent 下一步会知道')
    expect(source.facts()).toMatchObject({ remark: 'agent 下一步会知道', version })
    expect(news).toEqual([{ kind: 'changed' }])
    follows[0]!.say(null)
    expect(source.facts().remark).toBeUndefined()
    await save('mine again\n')
    expect(follows.map(({ isStopped }) => isStopped)).toEqual([true, false])
    follows[1]!.say('agent 下一轮会知道')
    stop()
    expect(follows[1]!.isStopped).toBe(true)
    expect(source.facts().remark).toBeUndefined()
  })

  it('is not asked for when nothing was written', async () => {
    const { follows, hearing } = heard()
    const { fake, save, source, pass } = await opened(undefined, undefined, hearing)
    const before = source.facts().version
    fake.write(CART, 'theirs\n')
    const saving = save('mine\n', before)
    await settle()
    pass()
    expect(await saving).toMatchObject({ kind: 'conflict' })
    expect(follows).toEqual([])
  })
})
