import { Context } from '@deepseek-ai/cordis'
import {
  BROWSER_BLOCK_KEY,
  BROWSER_BLOCK_SCHEMA_JSON,
  executionBrowserBlock,
} from '@omne-harness/browser-contract'
import { describe, expect, it, vi } from 'vitest'
import { contentDigest } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import {
  EXECUTION_BROWSER_BLOCK,
  browserBlockProducer,
  browserLiveBlock,
  browserLiveScopeBlock,
} from '../../../src/rows/browser/live-block.ts'
import { BROWSER_TOPIC, offerNoBrowser } from '../../../src/rows/browser/browser.ts'
import { fixtureTenant } from '../../entry/support.ts'

const sessionBlocks = vi.hoisted(() => ({ inputs: [] as unknown[] }))

vi.mock('@omne-harness/session-adapters/cordis', () => ({
  createSessionBlockPlugin: (input: unknown) => {
    sessionBlocks.inputs.push(input)
    return { marker: 'session-block-plugin', input }
  },
}))

describe('the browser block declaration of the host row', () => {
  it('names the browser topic the locality carries', () => {
    expect(BROWSER_TOPIC).toBe('execution.browser')
  })

  it('declares the producer, the block and the adoption as the release does', () => {
    expect(browserBlockProducer).toEqual({
      producer: '@omne-harness/harness-server/execution.browser',
    })
    expect(browserLiveBlock).toEqual({
      key: 'execution.browser',
      producer: { producer: '@omne-harness/harness-server/execution.browser' },
      declaration: executionBrowserBlock,
    })
    expect(EXECUTION_BROWSER_BLOCK).toEqual({
      owner: '@omne-harness/harness-server',
      name: 'execution.browser-block',
      revision: '1',
      digest: contentDigest(BROWSER_BLOCK_SCHEMA_JSON),
    })
    expect(BROWSER_BLOCK_KEY).toBe('execution.browser')
  })
})

describe('the browser block a tenant scope mounts', () => {
  it('supplies the live block of its context with the tenant, principal and coordinator', async () => {
    sessionBlocks.inputs.length = 0
    const root = new Context()
    try {
      await root.plugin({ name: 'no-browser', apply: child => offerNoBrowser(child) })
      const coordinator = async () => ({}) as never
      const scope = browserLiveScopeBlock(root, coordinator as never)
      const tenant = fixtureTenant('a')
      const principal = { label: 'principal' }
      const made = scope.plugin(tenant, principal) as unknown as {
        marker: string
        input: {
          name: string
          block: unknown
          tenant: unknown
          principal: unknown
          coordinator: unknown
          value: (access: unknown, work: unknown) => Promise<unknown>
        }
      }
      expect(made.marker).toBe('session-block-plugin')
      expect(made.input).toMatchObject({
        name: 'execution-browser-block',
        block: browserLiveBlock,
        tenant,
        principal,
        coordinator,
      })
      expect(sessionBlocks.inputs).toHaveLength(1)
      expect(
        await made.input.value(
          { principal: 'someone', tenant, session: 'ses-1' },
          { contextScopes: [] },
        ),
      ).toBeNull()
    } finally {
      await root.fiber.dispose()
    }
  })
})
