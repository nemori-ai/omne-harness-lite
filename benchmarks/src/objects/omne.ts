import { readOf, type RoundShape } from '../script.ts'
import { runRounds } from '../trajectory.ts'
import type { Continuation, Driver } from './object.ts'

const FILE = 'synthetic.txt'

const roundsOf = (work: Continuation): readonly RoundShape[] =>
  Array.from({ length: work.turns }, () => ({
    steps: [Array.from({ length: work.callsPerTurn }, () => readOf(FILE))],
    inputBytes: work.inputBytes,
    said: [{ textBytes: 0, reasoningBytes: 0 }, work.answer],
  }))

export const OMNE: Driver = {
  id: 'omne',
  title: 'omne: the release server of this checkout in the lab, driven through its protocol client',
  assembly: {
    object: 'omne',
    server: 'harness-server-lab',
    definition: 'coding',
    model: 'scripted gateway',
    storage: { backend: 'sqlite', journalMode: 'wal', synchronous: 'before-effects' },
    compactionTrigger: 'release',
  },
  paths: [
    'packages/session',
    'packages/agent',
    'packages/context',
    'packages/model',
    'packages/tool',
    'packages/storage',
    'packages/identity',
    'apps/harness-server/src',
    'benchmarks/src',
  ],
  limits: [
    'omne: a turn ends when the client reads that its input settled, polling the fate of the input; the lab starting is not in the turns.',
    'omne: every call is the Files tool reading the file; the calls counted are those the script made that the product answered before it asked the model again.',
  ],
  run: async (work, place) => {
    const trajectory = await runRounds(place, roundsOf(work), {
      files: { [FILE]: work.fileBytes },
      follow: true,
      history: false,
    })
    return {
      turns: trajectory.rounds.length,
      requests: trajectory.requests,
      calls: trajectory.steps.length * work.callsPerTurn,
      turnsMs: trajectory.wallMs,
      eachTurnMs: trajectory.rounds.map(round => round.wallMs),
      startMs: null,
      processorMs: trajectory.processorMs,
    }
  },
}
