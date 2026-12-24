import { describe, expect, it } from 'vitest'
import {
  identityStart,
  isCurrent,
  stepIdentity,
  type IdentityState,
} from '../src/identity-epoch.ts'
import {
  PROCESS_START,
  stepPhase,
  type ProcessEvent,
  type ProcessState,
} from '../src/process-phase.ts'

type Driver = 'd1' | 'd2'

const ID: IdentityState<Driver> = {
  epoch: 3,
  driver: 'd1',
  loaded: 'ready',
  inPlace: true,
  dirty: false,
}
const PENDING: IdentityState<Driver> = { ...ID, loaded: 'pending', inPlace: false }

describe('stepIdentity over the generation table', () => {
  it('starts empty and says which result is current', () => {
    expect(identityStart()).toEqual({
      epoch: 0,
      driver: null,
      loaded: 'none',
      inPlace: false,
      dirty: false,
    })
    expect(isCurrent(ID, 3, 'd1')).toBe(true)
    expect(isCurrent(ID, 3, 'd2')).toBe(false)
    expect(isCurrent(ID, 4, 'd1')).toBe(false)
  })

  it('loads a new driver under a new generation and joins the one already loading', () => {
    expect(stepIdentity(identityStart<Driver>(), { kind: 'ready', driver: 'd1' })).toEqual({
      state: { epoch: 1, driver: 'd1', loaded: 'pending', inPlace: false, dirty: false },
      effect: { do: 'load', epoch: 1, driver: 'd1', watch: true },
    })
    expect(stepIdentity(ID, { kind: 'ready', driver: 'd2' })).toEqual({
      state: { epoch: 4, driver: 'd2', loaded: 'pending', inPlace: false, dirty: false },
      effect: { do: 'load', epoch: 4, driver: 'd2', watch: true },
    })
    expect(stepIdentity(PENDING, { kind: 'ready', driver: 'd1' })).toEqual({
      state: PENDING,
      effect: { do: 'join' },
    })
    expect(stepIdentity(ID, { kind: 'ready', driver: 'd1' })).toEqual({
      state: ID,
      effect: { do: 'join' },
    })
    expect(stepIdentity({ ...ID, loaded: 'none' }, { kind: 'ready', driver: 'd1' })).toEqual({
      state: { ...ID, loaded: 'pending' },
      effect: { do: 'load', epoch: 3, driver: 'd1', watch: false },
    })
  })

  it('settles a load only while it is the current one', () => {
    expect(stepIdentity(PENDING, { kind: 'loaded', epoch: 3, driver: 'd1', ok: true })).toEqual({
      state: ID,
      effect: { do: 'settle', answer: 'ready' },
    })
    expect(stepIdentity(PENDING, { kind: 'loaded', epoch: 3, driver: 'd1', ok: false })).toEqual({
      state: { ...ID, loaded: 'none', inPlace: false },
      effect: { do: 'settle', answer: 'unavailable' },
    })
    for (const event of [
      { kind: 'loaded', epoch: 2, driver: 'd1', ok: true } as const,
      { kind: 'loaded', epoch: 3, driver: 'd2', ok: true } as const,
    ])
      expect(stepIdentity(PENDING, event)).toEqual({
        state: PENDING,
        effect: { do: 'settle', answer: 'unavailable' },
      })
    expect(stepIdentity(ID, { kind: 'loaded', epoch: 3, driver: 'd1', ok: true })).toEqual({
      state: ID,
      effect: { do: 'settle', answer: 'unavailable' },
    })
  })

  it('marks dirty only for the driver it watches, and exports only when dirty', () => {
    expect(stepIdentity(ID, { kind: 'changed', driver: 'd1' })).toEqual({
      state: { ...ID, dirty: true },
      effect: { do: 'quiet' },
    })
    expect(stepIdentity(ID, { kind: 'changed', driver: 'd2' })).toEqual({
      state: ID,
      effect: { do: 'none' },
    })
    expect(stepIdentity(identityStart<Driver>(), { kind: 'changed', driver: 'd1' })).toEqual({
      state: identityStart<Driver>(),
      effect: { do: 'none' },
    })
    expect(stepIdentity({ ...ID, dirty: true }, { kind: 'keep' })).toEqual({
      state: ID,
      effect: { do: 'export', epoch: 3, driver: 'd1' },
    })
    expect(stepIdentity(ID, { kind: 'keep' })).toEqual({ state: ID, effect: { do: 'none' } })
    expect(stepIdentity(identityStart<Driver>(), { kind: 'keep' })).toEqual({
      state: identityStart<Driver>(),
      effect: { do: 'none' },
    })
    expect(stepIdentity({ ...identityStart<Driver>(), dirty: true }, { kind: 'keep' })).toEqual({
      state: { ...identityStart<Driver>(), dirty: true },
      effect: { do: 'none' },
    })
  })

  it('puts dirty back when what a browser had was not kept, for that browser only', () => {
    expect(stepIdentity(ID, { kind: 'not-kept', driver: 'd1' })).toEqual({
      state: { ...ID, dirty: true },
      effect: { do: 'none' },
    })
    expect(stepIdentity(ID, { kind: 'not-kept', driver: 'd2' })).toEqual({
      state: ID,
      effect: { do: 'none' },
    })
  })

  it('has the identity out of the browser only once it was cleared there', () => {
    const asked = stepIdentity(ID, { kind: 'clear' }).state
    expect(asked.inPlace).toBe(true)
    expect(stepIdentity({ ...asked, dirty: true }, { kind: 'cleared' })).toEqual({
      state: { ...asked, inPlace: false, dirty: false },
      effect: { do: 'none' },
    })
  })

  it('ends and clears under a new generation, keeping the driver on clear', () => {
    expect(stepIdentity({ ...ID, dirty: true }, { kind: 'ended' })).toEqual({
      state: { epoch: 4, driver: null, loaded: 'none', inPlace: false, dirty: false },
      effect: { do: 'none' },
    })
    expect(stepIdentity({ ...ID, dirty: true }, { kind: 'clear' })).toEqual({
      state: { ...ID, epoch: 4, loaded: 'none', dirty: true },
      effect: { do: 'clear', epoch: 4 },
    })
  })
})

const UP: ProcessState = { ...PROCESS_START, phase: 'up', generation: 2, issued: 2 }
const STARTING: ProcessState = { ...PROCESS_START, phase: 'starting', issued: 1 }
const LEASING: ProcessState = { ...PROCESS_START, phase: 'leasing' }

const step = (state: ProcessState, event: ProcessEvent) => stepPhase(state, event)

describe('stepPhase over the process table', () => {
  it('starts a lease from none, joins what is under way, and refuses after a trip or a stop', () => {
    expect(step(PROCESS_START, { kind: 'ensure' })).toEqual({
      state: { ...PROCESS_START, phase: 'leasing', aborted: false },
      effect: { do: 'lease' },
    })
    expect(step(LEASING, { kind: 'ensure' })).toEqual({
      state: LEASING,
      effect: { do: 'join' },
    })
    expect(step(STARTING, { kind: 'ensure' })).toEqual({
      state: STARTING,
      effect: { do: 'join' },
    })
    expect(step(UP, { kind: 'ensure' })).toEqual({ state: UP, effect: { do: 'current' } })
    const ending: ProcessState = { ...PROCESS_START, phase: 'ending' }
    expect(step(ending, { kind: 'ensure' })).toEqual({
      state: ending,
      effect: { do: 'after-ending' },
    })
    for (const state of [
      { ...PROCESS_START, tripped: true },
      { ...PROCESS_START, stopped: true },
    ])
      expect(step(state, { kind: 'ensure' })).toEqual({ state, effect: { do: 'refuse' } })
  })

  it('answers a lease by its answer, and starts only when held', () => {
    expect(step(LEASING, { kind: 'leased', answer: 'held' })).toEqual({
      state: { ...PROCESS_START, phase: 'starting' },
      effect: { do: 'start' },
    })
    expect(step(LEASING, { kind: 'leased', answer: 'full' })).toEqual({
      state: PROCESS_START,
      effect: { do: 'answer', answer: 'capacity' },
    })
    expect(step(LEASING, { kind: 'leased', answer: 'unreachable' })).toEqual({
      state: PROCESS_START,
      effect: { do: 'answer', answer: 'unavailable' },
    })
    expect(step({ ...LEASING, aborted: true }, { kind: 'leased', answer: 'held' })).toEqual({
      state: { ...LEASING, aborted: true },
      effect: { do: 'release' },
    })
    expect(step(UP, { kind: 'leased', answer: 'held' })).toEqual({
      state: UP,
      effect: { do: 'none' },
    })
  })

  it('brings a started program up unless given up or failed', () => {
    expect(step(STARTING, { kind: 'started', ok: true })).toEqual({
      state: { ...STARTING, phase: 'up', issued: 2, generation: 2 },
      effect: { do: 'answer', answer: 'up' },
    })
    expect(step(STARTING, { kind: 'started', ok: false })).toEqual({
      state: STARTING,
      effect: { do: 'release' },
    })
    expect(step({ ...STARTING, aborted: true }, { kind: 'started', ok: true })).toEqual({
      state: { ...STARTING, aborted: true },
      effect: { do: 'stop-started' },
    })
    expect(step(UP, { kind: 'started', ok: true })).toEqual({ state: UP, effect: { do: 'none' } })
  })

  it('gives the seat back after a stopped start, an ending, or a failed one', () => {
    expect(step(STARTING, { kind: 'start-stopped' })).toEqual({
      state: STARTING,
      effect: { do: 'release' },
    })
    expect(step(UP, { kind: 'start-stopped' })).toEqual({ state: UP, effect: { do: 'none' } })
    expect(step(STARTING, { kind: 'released' })).toEqual({
      state: { ...PROCESS_START, issued: 1, aborted: false },
      effect: { do: 'answer', answer: 'unavailable' },
    })
    const ending: ProcessState = { ...PROCESS_START, phase: 'ending' }
    expect(step(ending, { kind: 'released' })).toEqual({
      state: PROCESS_START,
      effect: { do: 'none' },
    })
    expect(step(UP, { kind: 'released' })).toEqual({ state: UP, effect: { do: 'none' } })
  })

  it('ends only a program that is up, and stops on trip or stop by the phase it is in', () => {
    expect(step(UP, { kind: 'gone' })).toEqual({
      state: { ...UP, phase: 'ending', generation: 0 },
      effect: { do: 'end' },
    })
    expect(step(STARTING, { kind: 'gone' })).toEqual({
      state: STARTING,
      effect: { do: 'none' },
    })
    expect(step(UP, { kind: 'trip' })).toEqual({
      state: { ...UP, tripped: true },
      effect: { do: 'stop-up' },
    })
    expect(step({ ...UP, tripped: true }, { kind: 'trip' })).toEqual({
      state: { ...UP, tripped: true },
      effect: { do: 'none' },
    })
    expect(step(STARTING, { kind: 'trip' })).toEqual({
      state: { ...STARTING, tripped: true, aborted: true },
      effect: { do: 'abort' },
    })
    expect(step(LEASING, { kind: 'trip' })).toEqual({
      state: { ...LEASING, tripped: true, aborted: true },
      effect: { do: 'abort' },
    })
    expect(step(PROCESS_START, { kind: 'trip' })).toEqual({
      state: { ...PROCESS_START, tripped: true },
      effect: { do: 'none' },
    })
    expect(step(UP, { kind: 'stop' })).toEqual({
      state: { ...UP, stopped: true },
      effect: { do: 'settle-stop' },
    })
    expect(step(STARTING, { kind: 'stop' })).toEqual({
      state: { ...STARTING, stopped: true, aborted: true },
      effect: { do: 'abort' },
    })
    expect(step(LEASING, { kind: 'stop' })).toEqual({
      state: { ...LEASING, stopped: true, aborted: true },
      effect: { do: 'abort' },
    })
    expect(step(PROCESS_START, { kind: 'stop' })).toEqual({
      state: { ...PROCESS_START, stopped: true },
      effect: { do: 'none' },
    })
  })

  it('stops a quiet program only when the idle report is for its own generation', () => {
    expect(step(UP, { kind: 'idle', generation: 2, quiet: true })).toEqual({
      state: UP,
      effect: { do: 'stop-up' },
    })
    expect(step(UP, { kind: 'idle', generation: 1, quiet: true })).toEqual({
      state: UP,
      effect: { do: 'none' },
    })
    expect(step(UP, { kind: 'idle', generation: 2, quiet: false })).toEqual({
      state: UP,
      effect: { do: 'none' },
    })
    expect(step(STARTING, { kind: 'idle', generation: 1, quiet: true })).toEqual({
      state: STARTING,
      effect: { do: 'none' },
    })
    expect(step(STARTING, { kind: 'idle', generation: 0, quiet: true })).toEqual({
      state: STARTING,
      effect: { do: 'none' },
    })
  })
})
