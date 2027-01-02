// @module-tag slow
// A program that is run through Tools: what it does is judged as what a program that is called directly does.
import { describe, expect, it } from 'vitest'
import {
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  toolLedger,
  toolResults,
  type ReleaseTree,
  type ReleaseTreeOptions,
} from '../../support/release-tree.ts'
import { outcomeCame, lastResult, toolsCall } from '../../support/tools-flow.ts'
import {
  answerCard,
  endedRuns,
  pendingCard,
  setShell,
} from '../authorization/release-flow-support.ts'
import { reaching } from './reaching.ts'

const LIMIT = { timeout: 300_000 }
const program = (code: string, more: object = {}) =>
  toolsCall('call-program-through', 'execute', {
    name: 'Code',
    command: 'execute',
    arguments: { code, ...more },
  })
const calling = (code: string, options: Partial<ReleaseTreeOptions> = {}, more: object = {}) => {
  const call = program(code, more)
  return {
    script: toolCallsByRequest(asked =>
      asked.mentions('begin') && !asked.mentions(call.id) ? [call] : [],
    ),
    permission: 'bypass-permissions',
    addedRows: [reaching(['Code', 'Shell', 'Files'])],
    extraHistoryKinds: ['message.system_reminder'],
    ...options,
  }
}
const begin = (tree: ReleaseTree) => tree.startSession('begin', 'reaching')
const shells = (tree: ReleaseTree) =>
  toolLedger(tree.storageRoot).filter(row => row.tool === 'Shell')

/** Runs Shell on the computer itself, and says how the call ended. */
const TRY = `const run = async script => {
  try { return (await Shell.execute({ script, outside: 'host' })).stdout.trim() }
  catch (error) { return error.kind + ': ' + error.message }
}
`

it('reads files and runs commands', LIMIT, async () => {
  const code = `${TRY}const { entries } = await Files.list({ path: '.' })
return [Array.isArray(entries), await run('echo ran-in-a-program')]`
  const exitCode = await onReleaseTree(calling(code), async tree => {
    const session = await begin(tree)
    const said = await lastResult(tree, session, 1)
    expect(said).toContain('ran-in-a-program')
    expect(said).toContain('2 completed')
  })
  expect(exitCode).toBe(0)
})

describe('what its commands need to be released', () => {
  const asking = { permission: 'auto_permission' }

  it(
    'a card for each, kept past the time Tools waits for other calls; nothing runs before it is answered, and one answer releases one call',
    LIMIT,
    async () => {
      const code = `${TRY}return [await run('echo same-words'), await run('echo same-words')]`
      const exitCode = await onReleaseTree(calling(code, asking), async tree => {
        const session = await begin(tree)
        const first = await pendingCard(tree, session, 'the first command')
        expect(first.question).toMatchObject({
          kind: 'release',
          target: { tool: 'Shell', command: 'execute', preview: 'echo same-words' },
        })
        // Far longer than Tools waits on this stand before it answers for any other call.
        await new Promise(done => setTimeout(done, 15_000))
        expect(await pendingCard(tree, session, 'the first command, still')).toEqual(first)
        expect(shells(tree)).toEqual([])
        await answerCard(tree, first, ['--option', 'allow-once'], 'allow-the-first')
        const second = await pollUntil(
          'another card',
          () => pendingCard(tree, session, 'the second command'),
          card =>
            card.ref.cardId !== first.ref.cardId ||
            card.ref.request.requestId !== first.ref.request.requestId,
        )
        expect(shells(tree)).toHaveLength(1)
        await answerCard(tree, second, ['--option', 'deny-once'], 'deny-the-second')
        const said = await lastResult(tree, session, 1)
        expect(said).toContain('"same-words"')
        expect(said).toContain('the person did not allow it this time')
        expect(shells(tree)).toHaveLength(1)
      })
      expect(exitCode).toBe(0)
    },
  )

  it('nothing releases what is prohibited', LIMIT, async () => {
    const code = `${TRY}return await run('echo never')`
    const exitCode = await onReleaseTree(calling(code, asking), async tree => {
      await setShell(tree, 'deny', 'no-shell')
      const session = await begin(tree)
      const said = await lastResult(tree, session, 1)
      expect(said).toContain('a rule does not allow it')
      expect(shells(tree)).toEqual([])
      expect(await tree.cards({ sessionRef: session })).toEqual([])
    })
    expect(exitCode).toBe(0)
  })

  it.each([
    ['stops the turn', ['cancel-run', '--urgency', 'force']],
    ['cuts in', ['interrupt-input', '--text', 'one more']],
  ] as const)(
    'a person who %s while a card waits takes the card back, and nothing runs',
    LIMIT,
    async (_, [command, ...rest]) => {
      const code = `${TRY}return await run('echo never')`
      const exitCode = await onReleaseTree(calling(code, asking), async tree => {
        const session = await begin(tree)
        await pendingCard(tree, session, 'the command')
        const run = (await historyOf(tree, session)).findLast(entry => entry.kind === 'run.started')
        const named = command === 'cancel-run' ? ['--run', String(run?.payload['run'])] : []
        const acted = await tree.cli([command, '--session', session, ...named, ...rest])
        expect(acted.status, acted.stderr).toBe(0)
        await pollUntil(
          'the card to go',
          () => tree.cards({ sessionRef: session, states: ['pending'] }),
          cards => cards.length === 0,
        )
        await pollUntil(
          'the program to end',
          () => toolLedger(tree.storageRoot).find(row => row.tool === 'Code'),
          row => row?.phase === 'settled',
        )
        expect(shells(tree)).toEqual([])
      })
      expect(exitCode).toBe(0)
    },
  )
})

it(
  'a restart ends a program whose card was waiting: the card is taken back and the turn goes on, long before the recovery scan comes round',
  LIMIT,
  async () => {
    let session = ''
    const options = calling(`${TRY}return await run('echo never')`, {
      permission: 'auto_permission',
    })
    const exitCodes = await onReleaseTreeRuns(options, [
      async tree => {
        session = await begin(tree)
        await pendingCard(tree, session, 'the command')
      },
      async tree => {
        const from = Date.now()
        await pollUntil(
          'the card to go',
          () => tree.cards({ sessionRef: session, states: ['pending'] }),
          cards => cards.length === 0,
        )
        await endedRuns(tree, session, 1)
        // The scan comes round every 30 seconds.
        expect(Date.now() - from).toBeLessThan(20_000)
        expect(shells(tree)).toEqual([])
      },
    ])
    expect(exitCodes).toEqual([0, 0])
  },
)

describe('once the Tools call that started it waits no more', () => {
  const ENDED =
    'the Tools call that runs this program waits no more, and only while it waits can the calls of the program be allowed. Sending it again will not help. Instead: run a program through Tools again without run_in_background; where a part is done, one for the rest only.'
  /** Does as it is told: a program that heard the words above is followed by one that runs in front. */
  const following = (first: string, more: object, rest: string) => {
    const next = { ...program(rest), id: 'call-the-rest' }
    const begun = calling(first, {}, more)
    const script = toolCallsByRequest(asked => {
      if (!asked.mentions('begin')) return []
      if (!asked.mentions('call-program-through')) return [program(first, more)]
      return asked.mentions('Instead: run a program through Tools again') &&
        !asked.mentions(next.id)
        ? [next]
        : []
    })
    return { ...begun, script }
  }
  const restRan = async (tree: ReleaseTree, session: string) => {
    const history = await pollUntil(
      'the rest to run through Tools',
      () => historyOf(tree, session),
      entries => toolResults(entries).some(text => text.includes('the-rest-ran')),
    )
    expect(JSON.stringify(history)).toContain(ENDED)
  }

  it(
    'a program a person moved away finishes what it began and begins nothing more; one for the rest runs',
    LIMIT,
    async () => {
      const code = `${TRY}return [await run('sleep 12; echo begun'), await run('echo never')]`
      const options = following(code, {}, `${TRY}return await run('echo the-rest-ran')`)
      const exitCode = await onReleaseTree(options, async tree => {
        const session = await begin(tree)
        await pollUntil(
          'the command to run',
          () => shells(tree),
          rows => rows[0]?.phase === 'running',
        )
        const cut = await tree.cli(['interrupt-input', '--session', session, '--text', 'one more'])
        expect(cut.status, cut.stderr).toBe(0)
        await outcomeCame(tree, session, 'begun')
        await restRan(tree, session)
        expect(shells(tree)).toHaveLength(2)
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a program sent to the background from the start can only compute; the same in front runs',
    LIMIT,
    async () => {
      const code = `${TRY}return [6 * 7, await run('echo the-rest-ran')]`
      const options = following(code, { run_in_background: true }, code)
      const exitCode = await onReleaseTree(options, async tree => {
        const session = await begin(tree)
        await restRan(tree, session)
        expect(shells(tree)).toHaveLength(1)
      })
      expect(exitCode).toBe(0)
    },
  )

  it('the help of Code tells an agent that reads it through Tools', LIMIT, async () => {
    const help = { name: 'Code', command: 'help', arguments: {} }
    const call = toolsCall('call-help', 'execute', help)
    const script = toolCallsByRequest(asked =>
      asked.mentions('begin') && !asked.mentions(call.id) ? [call] : [],
    )
    const exitCode = await onReleaseTree({ ...calling(''), script }, async tree => {
      const said = await lastResult(tree, await begin(tree), 1)
      expect(said).toContain(
        'Called through Tools, a program that calls tools must run in the foreground: in the background all its calls are refused.',
      )
    })
    expect(exitCode).toBe(0)
  })
})
