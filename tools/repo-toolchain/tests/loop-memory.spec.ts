import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import { casesWithoutAssertions } from '../src/loop/sensors/assertions.ts'
import { detectDuplication } from '../src/loop/sensors/duplication.ts'
import { unitDigests } from '../src/metrics/complexity.ts'
import { buildReport } from '../src/metrics/report.ts'

setFlagsFromString('--expose-gc')
const collect = runInNewContext('gc') as () => void

const liveMegabytes = () => {
  collect()
  return process.memoryUsage().heapUsed / 2 ** 20
}

const FILES = 40
const PATTERNS = {
  assertionPattern: /^expect/u,
  helperPattern: undefined,
  typeTestPattern: undefined,
}
const UNIT = 'export function f(a: number, b: number) { if (a > b) return a + b\n return a * b }\n'
const filesUnder = (directory: string, name: string) =>
  Array.from({ length: FILES }, (_, at) => ({
    path: `packages/core/a/${directory}/${String(at)}${name}`,
    text: UNIT.repeat(250),
  }))

// 一整个仓库的语法树有几个 GB：逐文件的读数读完一份就要放掉那一份。
it.each([
  {
    reading: '结构度量',
    files: filesUnder('src', '.ts'),
    read: (files: ReturnType<typeof filesUnder>) =>
      buildReport({
        files,
        graph: { members: [], modules: [], edges: [], dependencies: [], findings: [] },
        thresholds: { warn: 10, alert: 12 },
        bands: { green: 8, yellow: 12, red: 20 },
      }).functions.length,
  },
  {
    reading: '函数摘要',
    files: filesUnder('src', '.ts'),
    read: (files: ReturnType<typeof filesUnder>) => files.map(unitDigests).length,
  },
  {
    reading: '没有断言的测试',
    files: filesUnder('tests', '.spec.ts'),
    read: (files: ReturnType<typeof filesUnder>) =>
      files.flatMap(file => casesWithoutAssertions(file, PATTERNS)).length,
  },
])('$reading 读完之后不留着语法树', ({ files, read }) => {
  const before = liveMegabytes()
  read(files)
  expect(liveMegabytes() - before).toBeLessThan(10)
  expect(files).toHaveLength(FILES)
})

it('查重复代码时，每个窗口只留着它在哪里，不留它的记号', async () => {
  const before = liveMegabytes()
  let atLastFile = 0
  const units = (file: number) =>
    Array.from({ length: 100 }, (_, at) => UNIT.replaceAll(/\b[fab]\b/gu, `$&${file}x${at}`))
  const files = Array.from({ length: FILES }, (_, at) => {
    const text = units(at).join('')
    return {
      path: `packages/core/a/src/${String(at).padStart(3, '0')}.ts`,
      get text() {
        if (at === FILES - 1 && atLastFile === 0) atLastFile = liveMegabytes()
        return text
      },
    }
  })
  await detectDuplication(files, { minTokens: 50, minLines: 5 })
  expect(atLastFile - before).toBeLessThan(25)
})
