// @module-tag slow
// What a person does through the pictures of a page. Nothing of it is on the screen.
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PageQuestion } from '@omne-harness/browser'
import type { HostSaid } from '@omne-harness/browser-host-local/host-protocol'
import { HostTab, LaunchedHost, packagedHost } from './support/host.ts'
import { frontPid, pasteboardCount, windowsOf } from './support/seat.ts'
import { type Site, serveIdp, serveSite } from './support/site.ts'

const darwin = process.platform === 'darwin'
const inFive = { timeout: 5_000, interval: 20 }
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
let site: Site
let host: LaunchedHost
let tab: HostTab
let copied: number

beforeAll(async () => {
  if (!darwin) return
  site = await serveSite()
  host = new LaunchedHost(packagedHost().executable)
  await host.ready
}, 120_000)
afterAll(async () => {
  if (darwin) await Promise.all([host.stop(), site.close()])
})
beforeEach(async ({ skip }) => {
  skip(!darwin, 'the host runs on macOS only')
  copied = pasteboardCount()
  tab = await host.open('person')
})
afterEach(async () => {
  if (!darwin) return
  await host.ask({ do: 'close', target: tab.target })
  expect(windowsOf(host.child.pid!)).toBe(0)
  expect(host.events.filter(each => each.event === 'trip')).toEqual([])
  expect(frontPid()).not.toBe(String(host.child.pid))
  expect(pasteboardCount()).toBe(copied)
})

const attend = (attended = true) => host.ask({ do: 'attend', target: tab.target, attended })
const watch = (width: number | null = 1600) => host.ask({ do: 'watch', target: tab.target, width })
const pictures = () => host.pictures.filter(each => each.target === tab.target)
const titled = (title: string | RegExp) =>
  vi.waitFor(async () => expect(await tab.title()).toMatch(title), inFive)
const at = async (path: string) => {
  await tab.go(`${site.origin}${path}`)
  await attend()
}

const pressNearTop = () => {
  const point = { fx: 0.05, fy: 0.12 }
  return tab.use(
    { act: 'down', button: 'left', clicks: 1, ...point },
    { act: 'up', button: 'left', clicks: 1, ...point },
  )
}

async function asked<K extends PageQuestion['kind']>(kind: K) {
  const last = await vi.waitFor(() => {
    const open = tab.told('asked').at(-1)
    if (open?.question.kind !== kind) throw new Error(`the person was not asked for ${kind}`)
    return open
  }, inFive)
  return {
    question: last.question as Extract<PageQuestion, { kind: K }>,
    answer: (answer: HostSaid | null) =>
      host.ask({ do: 'answer', target: tab.target, to: last.ask, answer }),
  }
}

describe('watching a page', () => {
  it('draws a moving page as fast as a screen does, each picture as the next of one stream', async () => {
    await tab.go(`${site.origin}/moving`)
    await watch()
    await vi.waitFor(() => expect(pictures().length).toBeGreaterThan(5), inFive)
    const from = pictures().length
    await sleep(2_000)
    const drawn = pictures().slice(from)
    expect(drawn.length / 2).toBeGreaterThan(40)
    const [first] = pictures()
    expect(first?.codec).toMatch(/^avc1\./u)
    expect([...(first?.bytes.subarray(0, 4) ?? [])]).toEqual([0, 0, 0, 1])
    expect(first).toMatchObject({ width: 1600, height: 1000 })
    const numbers = pictures().map(each => each.number)
    expect(numbers).toEqual(numbers.toSorted((one, other) => one - other))
    expect(drawn.every(each => each.codec === null)).toBe(true)
  })

  it('sends next to nothing of a page at rest, begins anew when asked again, and nothing once nobody watches', async () => {
    await tab.go(`${site.origin}/plain`)
    await watch()
    await vi.waitFor(() => expect(pictures().length).toBeGreaterThan(0), inFive)
    await sleep(1_200)
    const rested = pictures().length
    await sleep(800)
    expect(pictures().length).toBe(rested)
    await watch()
    await vi.waitFor(() => expect(pictures().length).toBeGreaterThan(rested), inFive)
    expect(pictures()[rested]?.codec).toMatch(/^avc1\./u)
    await watch(null)
    await sleep(100)
    const left = pictures().length
    await tab.go(`${site.origin}/moving`)
    await sleep(500)
    expect(pictures().length).toBe(left)
    await watch()
    await vi.waitFor(() => expect(pictures().length).toBeGreaterThan(left + 10), inFive)
    expect(pictures()[left]?.number).toBeGreaterThan(pictures()[left - 1]?.number ?? 0)
  })

  it('says what the page is and takes the size it is given', async () => {
    await tab.go(`${site.origin}/plain`)
    await watch(1200)
    await host.ask({ do: 'resize', target: tab.target, width: 600, height: 500 })
    await vi.waitFor(
      () =>
        expect(tab.told('face').at(-1)?.face).toMatchObject({
          url: `${site.origin}/plain`,
          title: 'plain',
          loading: false,
          width: 600,
          height: 500,
        }),
      inFive,
    )
    await vi.waitFor(
      () => expect(pictures().at(-1)).toMatchObject({ width: 1200, height: 1000 }),
      inFive,
    )
    expect(await host.ask({ do: 'resize', target: tab.target, width: 9, height: 9 })).toBe('failed')
  })
})

describe('the hands of the person in a page', () => {
  it('takes nothing of them until they have it, and nothing after', async () => {
    await tab.go(`${site.origin}/keys`)
    const key = () => tab.use({ act: 'key', key: 'a' })
    expect(await key()).toBe('failed')
    await attend()
    expect(await key()).toEqual({ to: 'use' })
    await titled('a')
    await attend(false)
    expect(await key()).toBe('failed')
    expect(await tab.title()).toBe('a')
  })

  it('types, composes as an input method does, and scrolls', async () => {
    await at('/keys')
    await tab.pressAt('Field')
    await tab.use(
      { act: 'compose', text: 'ni' },
      { act: 'compose', text: 'nihao' },
      { act: 'text', text: '你好' },
    )
    await titled('compositionstart,compositionend')
    const field = (await tab.page('tree')).find(node => node.role === 'textbox')
    expect(field?.value).toBe('你好')
    expect(tab.told('caret').at(-1)?.place).toMatchObject({ width: expect.any(Number) as number })
    await at('/tall')
    // The engine takes no wheel for a page it has not drawn yet; whoever scrolls has seen it.
    await watch()
    await vi.waitFor(() => expect(pictures().length).toBeGreaterThan(0), inFive)
    await tab.use({ act: 'wheel', fx: 0.5, fy: 0.5, dx: 0, dy: 300 })
    await titled('at 300')
  })

  it('copies and pastes as text that crosses with the command, never through the pasteboard of the person', async () => {
    await at('/input')
    const field = async () => (await tab.page('tree')).find(node => node.role === 'textbox')
    await tab.page('take', (await field())!.node)
    await tab.use({ act: 'paste', text: 'pasted 文字' })
    await vi.waitFor(async () => expect((await field())?.value).toBe('pasted 文字'), inFive)
    await tab.use({ act: 'key', key: 'Meta+a' }, { act: 'key', key: 'Meta+c' })
    await vi.waitFor(() => expect(tab.told('copied').at(-1)?.text).toBe('pasted 文字'), inFive)
    await at('/try/write')
    await tab.pressAt('Go')
    await titled('written')
    await vi.waitFor(() => expect(tab.told('copied').at(-1)?.text).toBe('from the page'), inFive)
  })

  it('goes to an address, back, forward and again', async () => {
    await at('/plain')
    await tab.use({ act: 'visit', url: `${site.origin}/input` })
    await titled('input')
    await tab.use({ act: 'back' })
    await titled('plain')
    await tab.use({ act: 'forward' })
    await titled('input')
    await tab.use({ act: 'reload' })
    await titled('input')
  })
})

describe('what a page asks of the person instead of the screen', () => {
  it('asks for an option of a list and for a date, and takes the answer as theirs', async () => {
    await at('/controls')
    await tab.pressAt('Plan')
    const list = await asked('option')
    expect(list.question.options.map(({ label }) => label)).toEqual(['Free', 'Pro'])
    await list.answer({ index: 1 })
    await vi.waitFor(async () => {
      const plan = (await tab.page('tree')).find(node => node.name === 'Plan')
      expect(plan?.value).toBe('Pro')
    }, inFive)
    await at('/day')
    await pressNearTop()
    const day = await asked('value')
    expect(day.question).toMatchObject({ type: 'date', value: '' })
    await day.answer({ value: '2026-12-24' })
    await titled('2026-12-24')
    await pressNearTop()
    await (await asked('value')).answer(null)
    expect(tab.told('settled')).toHaveLength(3)
  })

  it('asks what its dialogs ask, and whether to leave', async () => {
    await at('/try/confirm')
    await tab.pressAt('Go')
    await (await asked('confirm')).answer({})
    await titled('true')
    await at('/try/prompt')
    await tab.pressAt('Go')
    await (await asked('prompt')).answer({ text: 'Ada' })
    await titled('Ada')
    await at('/stay')
    await tab.use(
      { act: 'down', button: 'left', clicks: 1, fx: 0.5, fy: 0.5 },
      { act: 'up', button: 'left', clicks: 1, fx: 0.5, fy: 0.5 },
      { act: 'visit', url: `${site.origin}/plain` },
    )
    await (await asked('leave')).answer({})
    await titled('plain')
  })

  it('answers no for the person who gave the page back, and asks nobody from then on', async () => {
    await at('/try/confirm')
    await tab.pressAt('Go')
    await asked('confirm')
    await attend(false)
    await titled('false')
    expect(tab.told('settled')).toHaveLength(1)
    await tab.go(`${site.origin}/try/confirm`)
    await tab.click('Go')
    await titled('false')
    expect(tab.told('asked')).toHaveLength(1)
  })

  it('offers a menu for a link, and leaves a page its own', async () => {
    await at('/menu')
    await tab.pressAt('Link', 'right')
    const { question, answer } = await asked('menu')
    expect(question).toMatchObject({ link: `${site.origin}/plain`, edits: false })
    await answer(null)
    await tab.pressAt('Own', 'right')
    await titled('own')
    expect(tab.told('asked')).toHaveLength(1)
  })

  it('takes files the person picks and saves where the person says', async () => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'omne-agent-browser-files-')))
    try {
      const file = join(folder, 'note.txt')
      writeFileSync(file, 'hello')
      await at('/upload')
      await pressNearTop()
      const files = await asked('files')
      expect(files.question.several).toBe(true)
      await files.answer({ paths: [file] })
      await titled('note.txt hello')
      await at('/links')
      await tab.pressAt('save')
      const saving = await asked('download')
      expect(saving.question.name).toBe('report.bin')
      const path = join(folder, 'saved.bin')
      await saving.answer({ path })
      await vi.waitFor(
        () => expect(tab.told('saved')).toEqual([{ kind: 'saved', path, whole: true }]),
        inFive,
      )
      expect(readFileSync(path, 'utf8')).toBe('not for the disk')
      expect(tab.heard('download-refused')).toEqual([])
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  it('opens a window of the page as a tab beside it, so that a sign-in in one reaches the other', async () => {
    const idp = await serveIdp()
    try {
      await at(`/oauth?idp=${encodeURIComponent(idp.origin)}`)
      await tab.pressAt('Sign in with IdP')
      const opened = await vi.waitFor(() => {
        const event = host.events.find(each => each.event === 'opened' && each.by === tab.target)
        if (event?.event !== 'opened') throw new Error('nothing was opened')
        return new HostTab(host, event.target)
      }, inFive)
      await titled('signed in')
      await vi.waitFor(() => expect(opened.told('closed')).toHaveLength(1), inFive)
      await host.ask({ do: 'close', target: opened.target })
    } finally {
      await idp.close()
    }
  }, 15_000)
})
