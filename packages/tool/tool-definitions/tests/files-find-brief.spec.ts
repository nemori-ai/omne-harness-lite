import type { FileSearchEnd } from '@omne-harness/execution-environment-contract'
import { expect, it } from 'vitest'
import { createFilesAuthor, type FilesAuthorEnvironment } from '@omne-harness/tool-definitions'
import { filesFixture } from './fixtures/files.ts'
import { runRaw, value } from './run-author.ts'

const more: FileSearchEnd = { kind: 'more', after: { path: 'z' }, stopped: 'hits' }
const complete: FileSearchEnd = { kind: 'complete' }

async function found(paths: readonly string[], end = complete, more: object = {}) {
  const fixture = filesFixture()
  const { files } = fixture.environment
  const search: FilesAuthorEnvironment['files']['search'] = async request => {
    const answer = await files.search(request)
    if (answer.kind !== 'done') return answer
    const hits = paths.map((path, index) => ({
      path,
      object: { token: path },
      type: 'file' as const,
      line: { number: index + 1, excerpt: 'x' },
    }))
    return { ...answer, value: { ...answer.value, hits, end } }
  }
  const params = { path: '/', pattern: 'x', match: 'content', ...more }
  const given = await runRaw(value(createFilesAuthor(fixture.config)), 'find', params, {
    ...fixture.environment,
    files: { ...files, search },
  })
  return given as { text: string; brief?: string }
}

const many = ['a/x.ts', 'a/x.ts', 'b/y.ts', 'b/z.ts']
it.each([
  [['src/cart.ts'], complete, {}, 'cart.ts'],
  [['src/cart.ts', 'src/shop.ts'], complete, {}, 'cart.ts、shop.ts'],
  [['src/cart.ts', 'src/cart.ts'], complete, {}, 'cart.ts'],
  [many, complete, {}, '4 处，在 3 个文件里'],
  [many, more, {}, '4 处，在 3 个文件里，没找完'],
  [['src/cart.ts'], more, {}, 'cart.ts，没找完'],
  [many, complete, { after: '0:a' }, '又找到 4 处，在 3 个文件里'],
  [[], complete, {}, '没有找到'],
  [[], more, {}, '没有找到，没找完'],
  [[`${'long'.repeat(12)}.ts`], complete, {}, '1 处，在 1 个文件里'],
  [['a\nb'], complete, {}, '1 处，在 1 个文件里'],
] as const)(
  'a search that finds %j, and ends %j, asked with %j, says %s',
  async (paths, end, more, brief) => {
    const given = await found(paths, end, more)
    expect(given.brief).toBe(brief)
    expect(given.text).not.toContain('处，在')
  },
)
