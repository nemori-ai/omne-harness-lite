import { existsSync } from 'node:fs'
import { connect } from 'node:net'
import { dirname } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  Helper,
  HelperFailed,
  HelperLate,
  HelperLost,
  launchBySystem,
  PROTOCOL,
} from '../src/index.ts'
import { played, type Play } from './support.ts'

const open: Helper[] = []
const world = (play: Play, as?: Parameters<typeof played>[1]) => {
  const made = played(play, as)
  open.push(made.helper)
  return made
}
afterEach(async () => {
  await Promise.all(open.splice(0).map(helper => helper.close()))
})
const echo: Play = ask => ({ answer: ask['word'] })

describe('the helper', () => {
  it('is started by the first question and by no other, however many come at once', async () => {
    const { helper, starts } = world(echo)
    expect(starts).toHaveLength(0)
    const answers = await Promise.all(['a', 'b', 'c'].map(word => helper.ask('say', { word }, 500)))
    expect(answers.map(({ answer }) => answer)).toEqual(['a', 'b', 'c'])
    await helper.ask('say', {}, 500)
    expect(starts).toHaveLength(1)
  })

  it('gives each answer to the question it belongs to, in whatever order they come', async () => {
    let first: number | undefined
    const { helper } = world(({ ask }) => ((first ??= ask) === ask ? 'silent' : { answer: ask }))
    const lost = helper.ask('slow', {}, 100).catch((error: unknown) => error)
    expect((await helper.ask('quick', {}, 500)).answer).toBe(2)
    expect(await lost).toBeInstanceOf(HelperLate)
  })

  it('tells a question it could not do from its own going', async () => {
    const { helper, starts } = world(() => ({ failed: 'unreadable' }))
    await expect(helper.ask('x', {}, 500)).rejects.toThrow(HelperFailed)
    await expect(helper.ask('x', {}, 500)).rejects.toThrow(HelperFailed)
    expect(starts).toHaveLength(1)
  })

  it('lets one question go that had no answer in its time, and neither the others nor the helper with it', async () => {
    const { helper, starts, lines } = world(ask => (ask.do === 'hang' ? 'silent' : echo(ask)))
    const slow = helper.ask('hang', {}, 40)
    const other = helper.ask('hang', {}, 400).catch((error: unknown) => error)
    await expect(slow).rejects.toThrow(HelperLate)
    expect((await helper.ask('say', { word: 'still' }, 500)).answer).toBe('still')
    await sleep(200)
    expect((await helper.ask('say', { word: 'here' }, 500)).answer).toBe('here')
    expect(await other).toBeInstanceOf(HelperLate)
    expect(starts).toHaveLength(1)
    expect(lines).toEqual([])
  })

  it('asks the helper whether it is there once a question is late, and says in the log when it is not', async () => {
    const heard: string[] = []
    const { helper, lines } = world(ask => {
      heard.push(ask.do)
      return 'deaf'
    })
    const late = helper.ask('hang', {}, 40)
    await expect(late).rejects.toThrow('hang had no answer in its time')
    const other = helper.ask('hang', {}, 5000)
    await expect(other).rejects.toThrow('it does not answer at all')
    expect(heard).toEqual(['hang', 'ping', 'hang'])
    expect(lines).toEqual(['the computer helper is gone: it does not answer at all'])
  })

  it.each(['deaf', 'gone', 'nonsense'] as const)(
    'is let go when it is %s, every open question told so, and started anew by the next',
    async way => {
      let let_down = true
      const { helper, starts } = world(ask => (let_down ? way : echo(ask)))
      const both = [helper.ask('x', {}, 100), helper.ask('y', {}, 5000)]
      for (const { reason } of (await Promise.allSettled(both)) as PromiseRejectedResult[])
        expect(reason).toBeInstanceOf(HelperLost)
      let_down = false
      expect((await helper.ask('say', { word: 'back' }, 500)).answer).toBe('back')
      expect(starts).toHaveLength(2)
    },
  )

  it('is not believed without the word it was started with, nor when it speaks another version', async () => {
    for (const as of [{ token: 'guessed' }, { protocol: 99 }]) {
      const { helper, lines } = world(echo, as)
      await expect(helper.ask('say', {}, 500)).rejects.toThrow(HelperLost)
      expect(lines.join()).toContain('is gone')
    }
  })

  it('goes once nobody asks it anything for long, never while somebody waits, and comes back when asked', async () => {
    const { helper, starts } = world(ask => (ask.do === 'slow' ? 'silent' : echo(ask)), {
      idleMs: 60,
    })
    const slow = helper.ask('slow', {}, 200).catch(() => 'let down')
    await helper.ask('say', {}, 500)
    await sleep(120)
    expect(starts[0]!.destroyed).toBe(false)
    expect(await slow).toBe('let down')
    await helper.ask('say', {}, 500)
    await sleep(150)
    expect(starts.map(each => each.destroyed)).toEqual([true])
    expect((await helper.ask('say', { word: 'again' }, 500)).answer).toBe('again')
  })

  it('does not go in the middle of a question that came while it was idle', async () => {
    const { helper } = world(() => 'silent', { idleMs: 60 })
    await helper.begin()
    await expect(helper.ask('slow', {}, 200)).rejects.toThrow(HelperLate)
  })

  it('starts no other once it was closed, whoever asks', async () => {
    const { helper, starts } = world(echo)
    await helper.ask('say', {}, 500)
    await helper.close()
    await expect(helper.ask('say', {}, 500)).rejects.toThrow(HelperLost)
    await expect(helper.begin()).rejects.toThrow(HelperLost)
    expect(starts).toHaveLength(1)
  })

  it('puts neither its secret word nor what it sent into the log', async () => {
    const { helper, lines } = world(() => 'nonsense')
    await expect(helper.ask('x', {}, 500)).rejects.toThrow(HelperLost)
    let word = ''
    const nowhere = launchBySystem('/nowhere/none.app')
    const unstarted = new Helper({
      launch: (socket, token) => ((word = token), nowhere(socket, token)),
      log: line => void lines.push(line),
    })
    await expect(unstarted.ask('x', {}, 500)).rejects.toThrow(HelperLost)
    expect(lines).toHaveLength(2)
    expect(lines.join()).toMatch(/cannot be read.*did not start/su)
    expect(lines.join()).not.toMatch(new RegExp(`Rosebud|${word}`, 'u'))
  })

  it('leaves no directory behind, whether it came or not', async () => {
    const places: string[] = []
    const failing = new Helper({
      readyMs: 50,
      async launch(path) {
        places.push(dirname(path))
        expect(existsSync(path)).toBe(true)
        if (places.length === 1) throw new Error('no such app')
      },
    })
    await expect(failing.ask('x', {}, 100)).rejects.toThrow(HelperLost)
    await expect(failing.ask('x', {}, 100)).rejects.toThrow(HelperLost)
    expect(places.map(place => existsSync(place))).toEqual([false, false])
  })

  it('lets go of one that came by half, and does not keep it beside the next', async () => {
    const ended: string[] = []
    const half = new Helper({
      readyMs: 50,
      async launch(path, token) {
        const socket = connect(path)
        socket.on('close', () => ended.push('closed'))
        socket.write(`${JSON.stringify({ event: 'ready', token, protocol: PROTOCOL })}\n`)
      },
    })
    await expect(half.ask('x', {}, 100)).rejects.toThrow('it did not come')
    await vi.waitFor(() => expect(ended).toEqual(['closed']), 1_000)
    expect(half.here).toBe(false)
  })
})
