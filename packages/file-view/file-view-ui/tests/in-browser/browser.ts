import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build, preview } from 'vite'
import type { Lab } from './page.tsx'

declare global {
  interface Window {
    lab: Lab
  }
}

const BROWSER = process.env['OMNE_WALK_CHROME'] ?? chromium.executablePath()

/** Why no real browser can be had here; null when one can. */
export const missingBrowser = (): string | null =>
  existsSync(BROWSER)
    ? null
    : `no Chromium at ${BROWSER}: run playwright install chromium, or name one in OMNE_WALK_CHROME`

export type Stand = Readonly<{
  /** A page of its own, with nothing kept from the one before. */
  page: (asked?: Readonly<Record<string, string>>, width?: number) => Promise<Page>
  close: () => Promise<void>
}>

/** The page of these cases, built and served, in a real browser. */
export async function browserStand(): Promise<Stand> {
  const outDir = realpathSync(mkdtempSync(join(tmpdir(), 'omne-file-view-')))
  const shared = { configFile: false, root: import.meta.dirname, logLevel: 'error' } as const
  await build({
    ...shared,
    plugins: [react(), tailwindcss()],
    resolve: { conditions: ['source', 'module', 'browser', 'production'] },
    build: { outDir, emptyOutDir: true, minify: false, target: 'esnext' },
  })
  const server = await preview({ ...shared, build: { outDir }, preview: { port: 0 } })
  const origin = server.resolvedUrls?.local[0] ?? ''
  // Scrollbars take their room, as they do in the app.
  const browser: Browser = await chromium.launch({
    executablePath: BROWSER,
    ignoreDefaultArgs: ['--hide-scrollbars'],
  })
  const contexts: BrowserContext[] = []
  return {
    page: async (asked = {}, width = 560) => {
      const context = await browser.newContext({
        viewport: { width, height: 720 },
        deviceScaleFactor: 2,
        permissions: ['clipboard-read', 'clipboard-write'],
      })
      contexts.push(context)
      const page = await context.newPage()
      page.setDefaultTimeout(10_000)
      await page.goto(`${origin}?${new URLSearchParams(asked).toString()}`)
      await page.waitForFunction(() => 'lab' in window)
      return page
    },
    close: async () => {
      for (const context of contexts) await context.close()
      await browser.close()
      await server.close()
      rmSync(outDir, { recursive: true, force: true })
    },
  }
}
