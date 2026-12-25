import type { HeldDirectory } from '../../src/content-swap/held-directory.ts'

type Hold = (path: string, options: Readonly<{ followLast: boolean }>) => Promise<HeldDirectory>
type Call = (operation: string, name: string) => Promise<unknown> | undefined

/** Around every call on a directory held open, on whichever system: what throws in `after` is done and not told. */
export type HeldFaults = { before: Call | undefined; after: Call | undefined }

export const noFaults = (): HeldFaults => ({ before: undefined, after: undefined })

function watched(held: HeldDirectory, faults: HeldFaults): HeldDirectory {
  const around = Object.entries(held).map(([operation, does]) => {
    if (typeof does !== 'function' || operation === 'fold') return [operation, does]
    return [
      operation,
      async (...given: readonly unknown[]) => {
        const name = typeof given[0] === 'string' ? given[0] : ''
        await faults.before?.(operation, name)
        const answer: unknown = await Reflect.apply(does, held, given)
        await faults.after?.(operation, name)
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
