// @module-tag slow
import { describe, expect, it } from 'vitest'
import { BROWSER_HOST, browsable, serveTestSite } from '../../support/lab-browser.ts'
import { onReleaseTree } from '../../support/release-tree.ts'
import { noisePng } from '../media-access/support.ts'
import { desktop, doing, open, round, WEB } from './support.ts'

const screen = {
  screen: async () => ({
    kind: 'offered' as const,
    backend: {
      name: 'fixture',
      verification: 'contract-suite' as const,
      permission: async () => 'satisfied' as const,
      list: async () => [
        {
          id: 'left',
          name: 'Built-in',
          primary: true,
          pixels: { width: 64, height: 48 },
          scale: 2,
          origin: { x: 0, y: 0 },
        },
      ],
      capture: async () => ({ png: noisePng(64, 48), width: 64, height: 48 }),
    },
  }),
}
const TOOLS = ['Computer', 'Screen', 'Browser'] as const
const CAPABILITY = { Computer: 'desktop.use', Screen: 'screen.read', Browser: 'browser.use' }
const installs = [0, 1, 2, 3, 4, 5, 6, 7].map(bits =>
  TOOLS.filter((_, at) => (bits & (1 << at)) !== 0),
)

describe('Computer, Screen and Browser installed in every way', { skip: !browsable }, () => {
  it.each(installs.map(tools => [tools.join(' and ') || 'none of them', tools] as const))(
    'with %s: each that is there works once, and each that is not says so',
    { tags: ['slow'], timeout: 480_000 },
    async (_, installed) => {
      const has = (tool: (typeof TOOLS)[number]) => installed.includes(tool)
      const played = desktop()
      const site = await serveTestSite()
      const exclusions = has('Browser') ? [WEB] : []
      const options = {
        script: doing,
        permission: 'bypass-permissions',
        hostScreen: screen,
        ...(has('Browser') ? { hostBrowser: BROWSER_HOST } : {}),
        hostDevices: {
          ...(has('Screen') ? {} : { screen: false }),
          ...(has('Computer')
            ? { computer: { helper: played.app, stopped: played.stopped, exclusions } }
            : {}),
        },
      }
      try {
        const exitCode = await onReleaseTree(options, async tree => {
          const { results } = await round(tree, [
            open('Notes'),
            { tool: 'Screen', command: 'capture', params: {} },
            { tool: 'Browser', command: 'open', params: { url: `${site.origin}/form` } },
            open('Surf', { kind: 'web' }),
          ])
          for (const [at, tool] of TOOLS.entries())
            if (has(tool)) expect(results[at]).toMatch(new RegExp(`^done ${tool} `, 'u'))
            else
              expect(results[at]).toBe(
                `${tool} is not available now (dependency-unavailable:${CAPABILITY[tool]}). Continue without it.`,
              )
          if (has('Computer'))
            expect(results[3]).toContain(has('Browser') ? WEB.words : 'Page of https://a.example')
        })
        expect(exitCode).toBe(0)
      } finally {
        await site.close()
      }
    },
  )
})
