import type { GuestOutcome } from '@omne-harness/execution-environment-contract'
import {
  STRIKES_START,
  stepStrikes,
  type StrikeEvent,
  type Strikes,
} from '@omne-harness/plugin-protocol'

export type StrikesPorts = Readonly<{
  /** How many failed calls in a row stop a version; an operations setting of the row. */
  limit: number
  halt(tenant: string, name: string, version: string, reason: string): void
}>

export type StrikesHolder = Readonly<{
  /** One call of this version settled as the domain told; `hostFell` when the host did not give what the call asked of a port. */
  settled(
    tenant: string,
    name: string,
    version: string,
    kind: GuestOutcome['kind'],
    hostFell: boolean,
  ): void
  /** This version is no longer loaded: its count goes. */
  clear(tenant: string, name: string, version: string): void
}>

/** A call that found the plugin gone or the domain not there is nobody's failure; one that failed for what the host did not give is not the plugin's. */
const EVENTS: Readonly<Record<GuestOutcome['kind'], StrikeEvent | undefined>> = {
  answered: 'answered',
  threw: 'failed',
  'timed-out': 'failed',
  terminated: 'terminated',
  closed: undefined,
  unavailable: undefined,
}

/** The count of T2 for each version of each plugin of each tenant, in the process; at the limit the floor halts the version. */
export function createStrikes(ports: StrikesPorts): StrikesHolder {
  const counts = new Map<string, Strikes>()
  const keyOf = (tenant: string, name: string, version: string) => `${tenant}\n${name}\n${version}`
  return {
    settled(tenant, name, version, kind, hostFell) {
      const event = EVENTS[kind]
      if (event === undefined || (event === 'failed' && hostFell)) return
      const key = keyOf(tenant, name, version)
      const step = stepStrikes(counts.get(key) ?? STRIKES_START, event, ports.limit)
      if (step === 'unreachable') return
      counts.set(key, step.state)
      if (step.stop)
        ports.halt(
          tenant,
          name,
          version,
          `its calls failed ${String(ports.limit)} times in a row (each threw or ran past its time limit)`,
        )
    },
    clear(tenant, name, version) {
      counts.delete(keyOf(tenant, name, version))
    },
  }
}
