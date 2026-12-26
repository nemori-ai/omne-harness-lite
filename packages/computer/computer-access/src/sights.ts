import type { EndOf, FrameOf, FrameSource } from '@omne-harness/access-cordis-contract'
import type { WindowSight } from '@omne-harness/computer-contract'
import type { ComputerProtocol } from '@omne-harness/computer-protocol'
import { reached, undone, type WindowsInput } from './windows.ts'

type Watched = ComputerProtocol['observations']['observe-window']

function frameOf(sight: WindowSight): FrameOf<Watched> {
  if (sight.kind !== 'picture') return sight
  const { codec, past, ...picture } = sight.picture
  return {
    kind: 'picture',
    ...picture,
    ...(codec !== null && { codec }),
    ...(past !== null && { past }),
  }
}

export const windowSights =
  (prepare: WindowsInput['prepare']): FrameSource<Watched> =>
  async ({ principal, signal }, { tenant, window, pixels }) => {
    const ready = await prepare(principal, tenant)
    if ('outcome' in ready) return ready
    const { people } = ready
    const begun = await reached(() => people.watch(tenant, window, pixels))
    const not = undone(begun)
    if (not?.outcome === 'not-found')
      return { outcome: 'succeeded', frames: over(), paced: true, restsOnNothing: () => true }
    if (begun.kind !== 'answered' || begun.answer.kind !== 'given')
      return { outcome: 'basis-unavailable' }
    const watch = begun.answer.value
    const leave = () => void people.unwatch(tenant, watch).catch(() => undefined)
    async function* frames(): AsyncGenerator<FrameOf<Watched>, EndOf<Watched>> {
      signal.addEventListener('abort', leave, { once: true })
      try {
        while (!signal.aborted) {
          const reach = await people.sights(tenant, watch)
          if (reach.kind !== 'answered' || reach.answer.kind !== 'given')
            throw new Error('nobody tells what is to be seen now')
          const { sights, over } = reach.answer.value
          for (const sight of sights) yield frameOf(sight)
          if (over === 'closed') return 'closed'
          if (over === 'broke') throw new Error('the pictures of the window broke off')
        }
        return 'closed'
      } finally {
        signal.removeEventListener('abort', leave)
        leave()
      }
    }
    // A picture is not on the disk, and one who is slow is better shown the window as it is now.
    return { outcome: 'succeeded', frames: frames(), paced: true, restsOnNothing: () => true }
  }

async function* over(): AsyncGenerator<never, 'closed'> {
  yield* []
  return 'closed'
}
