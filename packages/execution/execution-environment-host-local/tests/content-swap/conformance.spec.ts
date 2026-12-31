import { readFile, writeFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import {
  contentChangesConformance,
  runConformanceCase,
} from '@omne-harness/execution-environment-contract/testing'
import { at, bench, by, clear, filesOf, holdsDirectories } from './changing.ts'

const cases = contentChangesConformance({
  async subject() {
    const b = await bench()
    let once: (() => Promise<void>) | undefined
    const facility = filesOf(b, {
      onStep: async step => {
        const act = once
        if (step !== 'checked' || act === undefined) return
        once = undefined
        await act()
      },
    })
    return {
      facility,
      directory: b.dir,
      by,
      request: at,
      put: (path, text) => writeFile(path, text),
      textAt: path => readFile(path, 'utf8').catch(() => undefined),
      onceChecked: act => (once = act),
      dispose: () => clear(b),
    }
  },
})

it.each(cases.map(each => [each.name, each] as const))(
  'the files of the host: %s',
  { skip: !holdsDirectories },
  async (_, each) => {
    expect((await runConformanceCase(each)).status).toBe('pass')
  },
)
