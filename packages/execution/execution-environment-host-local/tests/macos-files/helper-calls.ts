import type { ChangeHelper } from '../../src/macos-files/change-helper.ts'

type Module = {
  startChangeHelper(waitMs: number, file?: number): Promise<ChangeHelper | undefined>
}
type Before = (fn: string, paths: readonly string[]) => Promise<void>

/** The calls that change a name, by what Node calls the same on Linux. */
const names = new Map([
  ['remove', 'unlink'],
  ['remove-directory', 'rmdir'],
  ['add-name', 'link'],
  ['exchange', 'exchange'],
  ['move-over', 'rename'],
  ['move-to-free', 'link'],
])

function pathsOf(call: string, [, here = '', name = '', ...rest]: readonly string[]): string[] {
  const from = `${here}/${name}`
  const [second = ''] = rest
  if (call === 'add-name' || call === 'exchange') return [from, `${here}/${second}`]
  return rest.length === 0 ? [from] : [from, `${rest[1] ?? ''}/${rest[2] ?? ''}`]
}

/** The helper of a change, with something done before each of its calls that changes a name. */
export const withCalls = <M extends Module>(module: M, before: Before): M => ({
  ...module,
  startChangeHelper: async (...given: Parameters<Module['startChangeHelper']>) => {
    const helper = await module.startChangeHelper(...given)
    return (
      helper && {
        ...helper,
        call: async (...fields: readonly string[]) => {
          const [call = '', ...asked] = fields
          const fn = names.get(call)
          if (fn !== undefined) await before(fn, pathsOf(call, asked))
          return helper.call(...fields)
        },
      }
    )
  },
})
