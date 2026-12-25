/** @module-tag slow */
// Slow, and asked for by name: OMNE_EXPOSED is a program that says for how long a person could see anything of what is done
// here. Agents work at once in applications of the system that nobody sees; what came of it, the disk and the windows say.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ActStep, PersonInput } from '@omne-harness/computer-contract'
import { expect, it } from 'vitest'
import { endStarted, mayTry } from './real-apps.ts'
import { realDesktop } from './real-desktop.ts'

const EXPOSED = process.env['OMNE_EXPOSED']
const WORK = process.env['OMNE_OWN_WORK'] !== undefined

it(
  'works in several applications at once where nobody sees them',
  {
    skip: EXPOSED === undefined || !WORK,
    timeout: 200_000,
  },
  async () => {
    const place = realpathSync(mkdtempSync(join(tmpdir(), 'own-work-')))
    const paper = (name: string) => {
      const file = join(place, `${name}.txt`)
      writeFileSync(file, 'old\n')
      return file
    }
    const { helper, desktop } = realDesktop()
    const witness = spawn(EXPOSED!, [], { stdio: ['ignore', 'pipe', 'inherit'] })
    let told = ''
    let isBack = false
    witness.stdout.on('data', chunk => (told += String(chunk)))
    const over = new Promise<void>(done => witness.on('exit', () => done()))
    void over.then(() => ((isBack = true), helper.close()))
    const came: Record<string, unknown> = {}

    async function agent(scope: string, app: string, file?: string) {
      const known = await desktop.identify('mine', app)
      if (known.kind === 'refused') throw new Error(JSON.stringify(known.refusal))
      const allowed = { app: known.value.key, class: known.value.class, site: null }
      const opened = await desktop.open('mine', scope, {
        allowed,
        window: null,
        ...(file && { file }),
      })
      if (opened.kind === 'refused') throw new Error(JSON.stringify(opened.refusal))
      const { window } = opened.value.window
      const at = { allowed, window }
      const read = async (what: 'text' | 'structure') => {
        const all = await desktop.read('mine', scope, { ...at, what, scope: null, cursor: null })
        if (all.kind === 'refused') throw new Error(JSON.stringify(all.refusal))
        return all.value.content
      }
      const ref = async (which: RegExp) => which.exec(await read('structure'))?.[1] ?? 'none'
      const act = async (...steps: ActStep[]) => {
        const done = await desktop.act('mine', scope, { ...at, steps, look: false })
        return done.kind === 'refused' ? done.refusal : done.value.steps
      }
      return { window, read, ref, act }
    }

    const writes = async (scope: string, name: string) => {
      const file = paper(name)
      const { ref, act } = await agent(scope, 'TextEdit', file)
      const on = await ref(/text area .*?ref=(\S+)/u)
      const text = `${name} 写的 🍎\nsecond line\n`
      const did = await act(
        { do: 'fill', on, text, where: 'all', finish: 'stay' },
        { do: 'press', key: 's', held: ['cmd'] },
      )
      await sleep(800)
      came[name] = { did, saved: readFileSync(file, 'utf8') === text }
    }
    const counts = async () => {
      const { ref, act, read } = await agent('sum', 'Calculator')
      const button = (name: string) => ref(new RegExp(`button "${name}" .*?ref=(\\S+)`, 'u'))
      const did: unknown[] = []
      // What is clear already does not change by being cleared, and ends the batch it is in.
      for (const name of ['All Clear', '1', '2', 'Add', '3', '0', 'Equals'])
        did.push(await act({ do: 'click', on: await button(name), times: 1, held: [] }))
      came['sum'] = { did, shows: (await read('text')).includes('42') }
    }
    const looksUp = async () => {
      const { ref, act, read } = await agent('word', 'Dictionary')
      const on = await ref(/text field .*?ref=(\S+)/u)
      const did = await act({ do: 'fill', on, text: 'harness', where: 'all', finish: 'enter' })
      await sleep(1_500)
      came['word'] = { did, shows: /harness/iu.test(await read('text')) }
    }
    const takenOver = async () => {
      const file = paper('person')
      const { window } = await agent('person', 'TextEdit', file)
      const listed = await desktop.person.windows('mine')
      const mine =
        listed.kind === 'given'
          ? listed.value.windows.find(({ title }) => title.startsWith('person'))
          : undefined
      if (mine === undefined) throw new Error(`no ${window} among the windows of the person`)
      const watched = await desktop.person.watch('mine', mine.window, 800)
      await desktop.person.take('mine', mine.window, null)
      const inputs: PersonInput[] = [
        { act: 'down', button: 'left', clicks: 1, x: 5_000, y: 5_000, held: [] },
        { act: 'up', button: 'left', clicks: 1, x: 5_000, y: 5_000, held: [] },
        { act: 'key', key: 'a', held: ['cmd'] },
        { act: 'text', text: '人在画面里写的' },
        { act: 'key', key: 's', held: ['cmd'] },
      ]
      const used = await desktop.person.use('mine', mine.window, { by: 't', number: 1, inputs })
      let pictures = 0
      for (const until = Date.now() + 1_500; watched.kind === 'given' && Date.now() < until;) {
        const sights = await desktop.person.sights('mine', watched.value)
        if (sights.kind === 'given')
          pictures += sights.value.sights.filter(({ kind }) => kind === 'picture').length
      }
      came['person'] = { used, pictures, saved: readFileSync(file, 'utf8') }
      await desktop.person.giveBack('mine', mine.window, 'done')
    }

    try {
      const free = ['TextEdit', 'Calculator', 'Dictionary'].map(mayTry)
      expect(free).toEqual([true, true, true])
      const noted = (name: string, work: () => Promise<unknown>) =>
        work().catch((error: unknown) => (came[name] = String(error)))
      // Three applications at once, and in one of them two agents, each with a paper of its own.
      await Promise.all([
        noted('one', () => writes('one', 'one')),
        noted('sum', counts),
        noted('word', looksUp),
      ])
      await Promise.all([
        noted('two', () => writes('two', 'two')),
        noted('three', () => writes('three', 'three')),
      ])
      await noted('person', takenOver)
      for (const scope of ['one', 'two', 'three', 'sum', 'word', 'person'])
        await desktop.done('mine', scope, null)
      await sleep(1_500)
    } finally {
      endStarted()
      await sleep(500)
      await helper.close()
      if (!isBack) witness.kill('SIGTERM')
      await over
      process.stdout.write(`${JSON.stringify(came, null, 1)}\n${told}\n`)
    }
    const good = { saved: true }
    expect(came).toMatchObject({ one: good, two: good, three: good })
    expect(came).toMatchObject({ sum: { shows: true }, word: { shows: true } })
    expect(came['person']).toMatchObject({ saved: '人在画面里写的' })
    expect(told).not.toContain('露 ')
  },
)
