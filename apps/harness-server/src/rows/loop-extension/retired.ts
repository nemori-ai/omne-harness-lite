import type { Context } from '@deepseek-ai/cordis'
import { settleLedgers } from '@omne-harness/loop-extension-host-local'
import { localityKey, type Locality } from '../../locality/index.ts'
import { retiredPlaces } from '../../locality/retired-slots.ts'

/** The ledgers of slots beyond the configured workers have one writer: the process that holds the system, or the only process. */
export function settleRetiredLedgers(
  ctx: Context,
  base: string,
  warn: (text: string) => void,
): void {
  ctx.inject([localityKey], function retiredLedgers(child) {
    const locality = child.get(localityKey) as Locality
    let running: Promise<void> | undefined
    const settle = (): Promise<void> =>
      (running ??= (async () => {
        for (const directory of await retiredPlaces(base, locality.slots().length))
          await settleLedgers(directory)
      })()
        .catch((error: unknown) => warn(`retired call ledgers: ${String(error)}`))
        .finally(() => (running = undefined)))
    if (locality.selfSlot() === undefined) return void settle()
    child.effect(() => {
      const job = locality.systemJob('loop-extension.retired-ledgers', reason =>
        reason === 'gained' ? settle() : undefined,
      )
      return () => job.withdraw()
    }, 'loop-extension.retired-ledgers')
  })
}
