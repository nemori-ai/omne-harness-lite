import { Context } from '@deepseek-ai/cordis'
import {
  BROWSER_BLOCK_KEY,
  BROWSER_BLOCK_SCHEMA_JSON,
  executionBrowserBlock,
} from '@omne-harness/browser-contract'
import { describe, expect, it } from 'vitest'
import { contentDigest } from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import {
  EXECUTION_BROWSER_BLOCK,
  browserBlockProducer,
  browserLiveBlock,
  browserLiveSessionBlock,
} from '../../../src/rows/browser/live-block.ts'
import { BROWSER_TOPIC, offerNoBrowser } from '../../../src/rows/browser/browser.ts'
import { fixtureTenant } from '../../entry/support.ts'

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

describe('the browser block the release puts on session.context-blocks', () => {
  it('is born with the session and reads the live block of its context', async () => {
    const root = new Context()
    try {
      await root.plugin({ name: 'no-browser', apply: child => offerNoBrowser(child) })
      const block = browserLiveSessionBlock(root)
      expect(block.born).toBe(browserLiveBlock)
      const access = { principal: 'someone', tenant: fixtureTenant('a'), session: 'ses-1' as never }
      expect(await block.read(access, { contextScopes: [] })).toBeNull()
    } finally {
      await root.fiber.dispose()
    }
  })
})
