import { describe, expect, it } from 'vitest'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import {
  layersGiven,
  releasesToHost,
  standingAt,
  whyNowhere,
  type EnvironmentPermission,
} from '../../src/entry/tool-layers.ts'
import { forwardWorld } from './tool-forward-support.ts'

const SANDBOX = 'stateless_sandbox'
const HOST = 'host_machine'
const world = await forwardWorld()
const definitionOf = (name: Parameters<typeof world.request>[0]): ToolDefinition =>
  world.request(name).availability.definition

const permissions: readonly EnvironmentPermission[] = ['computed', 'never-host', 'host']
const places = permissions.flatMap(permission =>
  [true, false].map(sandbox => ({ sandbox, permission })),
)

describe('the layers a tool that starts processes is given', () => {
  const shell = definitionOf('Shell')
  it.each([
    [{ sandbox: true, permission: 'computed' }, [SANDBOX, HOST]],
    [{ sandbox: true, permission: 'never-host' }, [SANDBOX]],
    [{ sandbox: true, permission: 'host' }, [HOST]],
    [{ sandbox: false, permission: 'computed' }, [HOST]],
    [{ sandbox: false, permission: 'never-host' }, []],
    [{ sandbox: false, permission: 'host' }, [HOST]],
  ] as const)('%j', (place, layers) => {
    expect(layersGiven(shell, place)).toEqual(layers)
  })

  it.each(['Files', 'Web', 'Code'] as const)(
    '%s starts none, so nothing here decides for it',
    name => {
      for (const place of places) expect(layersGiven(definitionOf(name), place)).toBeNull()
    },
  )
})

describe('a call is released where it runs, whatever it says and wherever it is (TL-101, TL-102)', () => {
  const terminal = { id: 't', generation: 'g' }
  const said = [
    ['execute', { script: 'x' }],
    ['execute', { script: 'x', terminal }],
    ['execute', { script: 'x', outside: 'host' }],
    ['execute', { script: 'x', outside: 'example.com:443' }],
    ['execute', { script: 'x', outside: 'localhost:1' }],
    ['execute', { script: 'x', outside: 'nonsense' }],
    ['execute', { script: 'x', outside: 7 }],
    ['execute', null],
    ['create_session', {}],
    ['close_session', { terminal }],
    ['info', {}],
    ['help', {}],
  ] as const

  it('is asked at the gate of the host exactly when it runs there, and never may run on both', () => {
    let seen = 0
    for (const place of places)
      for (const [command, params] of said) {
        const effectiveArguments =
          params === null ? '{' : JSON.stringify({ command, intent: 'i', params })
        const call = { definition: definitionOf('Shell'), command, effectiveArguments }
        const standing = standingAt(call, place)
        const about = JSON.stringify([place, command, params, standing])
        seen += 1
        if (standing === 'nowhere') {
          expect(place.permission, about).toBe('never-host')
          expect(whyNowhere(place)).toMatch(/setting/u)
          continue
        }
        const { layers, gate } = standing
        expect(layers, about).toHaveLength(1)
        const id = gate.kind === 'gate' ? gate.gate.id : null
        if (id === 'read') continue
        expect(releasesToHost(standing), about).toBe(layers![0] === HOST)
        expect(id === 'host', about).toBe(layers![0] === HOST)
        expect(standing.under?.id, about).toBe('run')
      }
    expect(seen).toBe(places.length * said.length)
  })
})
