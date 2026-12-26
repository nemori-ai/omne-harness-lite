import type { LandingNow } from '@omne-harness/dispatch-contract'
import type {
  AttachedNow,
  ForeseenGate,
  IsolationPorts,
  LayAnswer,
  PlaceForNew,
} from '../copies-port.ts'
import type { PortRead } from '../ports.ts'

type Usable = Extract<AttachedNow, { lacks: null }>
export const attachedRoot = (name: string, change: Partial<Usable> = {}): Usable => ({
  at: name,
  name,
  workspace: `wsp_${name}`,
  instance: `wsi_${name}`,
  directory: `/src/${name}`,
  writable: true,
  main: false,
  lacks: null,
  ...change,
})
export const lackingRoot = (name: string, lacks: string, main = false): AttachedNow => ({
  at: name,
  name,
  writable: true,
  main,
  lacks,
})

type Asked<K extends keyof Ports> = Parameters<Ports[K]>[1]
type Ports = Pick<IsolationPorts['copies'], 'lay'> & Pick<IsolationPorts['workspaces'], 'forNew'>

export type FakeIsolation = IsolationPorts &
  Readonly<{
    laid: readonly Asked<'lay'>[]
    placed: readonly Asked<'forNew'>[]
    dropped: readonly string[]
    attach(...roots: readonly AttachedNow[]): void
    /** The next lays answer these, one each, before copies are laid again. */
    layNext(...answers: readonly LayAnswer[]): void
    placeNext(...answers: readonly PlaceForNew[]): void
    dropNext(...answers: readonly ('discarded' | 'unknown')[]): void
    foresees(gates: PortRead<readonly ForeseenGate[]>): void
    lands(landing: LandingNow | 'unavailable'): void
    readable(on: boolean): void
  }>

/** Copies nobody lays: each asked for is said to be there, at `/copies/<operation>/<name>`. */
export function fakeIsolation(): FakeIsolation {
  let attached: readonly AttachedNow[] = [attachedRoot('shop', { main: true })]
  let gates: PortRead<readonly ForeseenGate[]> = { kind: 'read', value: [] }
  let landing: PortRead<LandingNow> = { kind: 'read', value: { kind: 'landing' } }
  let canRead = true
  const lays: LayAnswer[] = []
  const places: PlaceForNew[] = []
  const drops: ('discarded' | 'unknown')[] = []
  const laid: Asked<'lay'>[] = []
  const placed: Asked<'forNew'>[] = []
  const dropped: string[] = []
  return {
    laid,
    placed,
    dropped,
    attach: (...roots) => void (attached = roots),
    layNext: (...answers) => void lays.push(...answers),
    placeNext: (...answers) => void places.push(...answers),
    dropNext: (...answers) => void drops.push(...answers),
    foresees: next => void (gates = next),
    lands: next =>
      void (landing =
        next === 'unavailable' ? { kind: 'unavailable' } : { kind: 'read', value: next }),
    readable: on => void (canRead = on),
    copies: {
      async lay(_tenant, asked) {
        laid.push(asked)
        const copied = asked.roots.filter(({ writable }) => writable)
        return (
          lays.shift() ?? {
            kind: 'laid',
            roots: copied.map(({ at, directory }) => ({
              at,
              source: directory,
              root: `/copies/${at}`,
              copy: `wsi_copy_${at}`,
            })),
          }
        )
      },
      async discard(_tenant, operation) {
        const answer = drops.shift() ?? 'discarded'
        if (answer === 'discarded') dropped.push(operation)
        return answer
      },
      landing: async () => landing,
    },
    workspaces: {
      at: async () => (canRead ? { kind: 'read', value: attached } : { kind: 'unavailable' }),
      async forNew(_tenant, asked) {
        placed.push(asked)
        return places.shift() ?? { kind: 'placed', place: `${asked.place} in copies` }
      },
    },
    permissions: { foresee: async () => gates },
  }
}
