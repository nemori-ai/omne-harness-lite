import type { HeldDirectory } from '../../src/content-swap/held-directory.ts'

type Hold = (path: string, options: Readonly<{ followLast: boolean }>) => Promise<HeldDirectory>
type Call = (operation: string, names: readonly string[]) => Promise<unknown> | undefined

/** Around every call on a directory held open, on whichever system: what throws in `after` is done and not told. */
export type HeldFaults = { before: Call | undefined; after: Call | undefined }

export const noFaults = (): HeldFaults => ({ before: undefined, after: undefined })

/** A name given as it is, or as a place in another directory. */
const nameOf = (given: unknown): readonly string[] => {
  const name = typeof given === 'object' && given !== null ? Reflect.get(given, 'name') : given
  return typeof name === 'string' ? [name] : []
}

function watched(held: HeldDirectory, faults: HeldFaults): HeldDirectory {
  const around = Object.entries(held).map(([operation, does]) => {
    if (typeof does !== 'function' || ['fold', 'isLeft'].includes(operation))
      return [operation, does]
    return [
      operation,
      async (...given: readonly unknown[]) => {
        const names = given.flatMap(nameOf)
        await faults.before?.(operation, names)
        const answer: unknown = await Reflect.apply(does, held, given)
        await faults.after?.(operation, names)
        return operation === 'enter' ? watched(answer as HeldDirectory, faults) : answer
      },
    ]
  })
  return { ...held, ...(Object.fromEntries(around) as Partial<HeldDirectory>) }
}

/** The module that holds directories open on a system, with the faults around it. */
export const withFaults = <M extends { hold: Hold }>(module: M, faults: HeldFaults): M => ({
  ...module,
  hold: async (...given: Parameters<Hold>) => watched(await module.hold(...given), faults),
})

export const failWith = (code: string) => Object.assign(new Error(code), { code })
