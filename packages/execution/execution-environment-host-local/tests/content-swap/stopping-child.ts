/** Makes one change of a file and is killed where the change has got to; says so first by the exit signal alone. */
import { hostObjectToken } from '../../src/host-files.ts'
import type { SwapStep } from '../../src/content-swap/file-swap.ts'
import { common, digestOf, filesOf, text } from './changing.ts'

const [, , operation, step, base, path] = process.argv as [
  string,
  string,
  string,
  SwapStep,
  string,
  string,
]
const files = filesOf(
  { base, dir: `${base}/work`, state: `${base}/state` },
  {
    rooted: true,
    onStep: async done => {
      if (done !== step) return
      process.kill(process.pid, 'SIGKILL')
      await new Promise(() => undefined)
    },
  },
)
const named = await hostObjectToken(operation === 'create' ? `${base}/work` : path)
const request = { ...common, path, named, bytes: text('after') }
const expected = { digest: digestOf('before') }
const answer = await {
  checked: () => files.write({ ...request, mode: 'replace', expected }),
  plain: () => files.write({ ...request, mode: 'replace' }),
  create: () => files.write({ ...request, mode: 'create', expected: 'absent' }),
  remove: () => files.remove({ ...request, recursive: false, expected }),
  batch: () => files.commitBatch({ ...common, entries: [{ ...request, expected }] }),
}[operation as 'checked' | 'plain' | 'create' | 'remove' | 'batch']()
throw new Error(`the change went to its end: ${JSON.stringify(answer)}`)
