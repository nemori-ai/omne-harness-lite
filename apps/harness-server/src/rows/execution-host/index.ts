import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import {
  createHostFilesPlugin,
  hostScreen,
} from '@omne-harness/execution-environment-host-local/cordis'
import { screenDevice, type HostDevice } from '@omne-harness/execution-environment-host-local'
import { browserDevice } from '@omne-harness/browser-host-local'
import { executionEnvironmentKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import { z } from 'zod'
import { ConfigError } from '../../config-schema.ts'
import { instantTextOf } from '../../entry/time.ts'
import type { HostFilesRuntime } from '../../host-files.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { defineRow } from '../../row.ts'
import { offerBrowser, offerNoBrowser, systemBrowser, type BrowserSource } from '../browser/browser.ts'
import { browserDecisionsFor } from '../browser/browser-decisions.ts'
import { recordHostOffers } from './offers.ts'

export const hostFactoryBindings: Readonly<Record<string, string>> = {
  executionHost: 'execution-host',
}

const absolutePath = z
  .string()
  .refine(value => (process.platform === 'win32' ? /^[a-z]:[\\/]/i.test(value) : isAbsolute(value)))
const rowConfig = z
  .object({
    stateDirectory: absolutePath,
    maintainIntervalMs: z.number().int().positive().safe().default(60000),
    /** False: the host does not look for a screen backend and offers no `screen`. */
    screen: z.boolean().default(true),
    /** Absent: the host offers no `browser`. */
    browser: z
      .object({
        /** The host program the browsers of this machine run in. */
        executable: absolutePath,
        /** How many browser processes this machine runs at once, across every worker. */
        processes: z.number().int().positive().max(32).default(2),
        tabsPerTenant: z.number().int().positive().safe().default(20),
        readCharsMax: z.number().int().positive().safe().default(64_000),
        proxy: z
          .object({
            server: z.string().trim().min(1),
            bypass: z.string().optional(),
            username: z.string().optional(),
            password: z.string().optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
  })
  .passthrough()

export type ScreenChoice = Readonly<{ screen: () => ReturnType<typeof hostScreen> }>

export type HostSources = ScreenChoice & Readonly<{ browser: BrowserSource }>

/** The screen and browser backends of the system this process runs on; `front` is the server's front door. */
export const systemSources = (front: number): HostSources => ({
  screen: () => hostScreen(),
  browser: systemBrowser(front),
})

/** A tenant's quota holds for the whole tenant: each worker counts its own and adds what the others hold. */
function countedAcrossWorkers(ctx: Context, runtime: HostFilesRuntime): void {
  ctx.inject([localityKey], child => {
    const locality = child.get(localityKey) as Locality
    child.effect(() => {
      const limit = locality.limit('execution-host.unsettled', key =>
        runtime.domain.unsettled(key === '' ? null : key),
      )
      const undo = runtime.domain.beside(tenant => limit.elsewhere(tenant ?? ''))
      return () => {
        undo()
        limit.withdraw()
      }
    }, 'execution-host.quota')
  })
}

export function createExecutionHostBinding(runtime: HostFilesRuntime, sources: HostSources) {
  const factory = createHostFilesPlugin(runtime.domain)
  function parseConfig(value: unknown) {
    const parsed = rowConfig.safeParse(value)
    if (!parsed.success)
      throw new ConfigError('invalid-config', 'invalid execution-host configuration')
    const { maintainIntervalMs, screen, browser, ...memberInput } = parsed.data
    const member = factory.Config['~standard'].validate(memberInput)
    if ('issues' in member)
      throw new ConfigError('invalid-config', 'invalid execution-host configuration')
    return {
      maintainIntervalMs,
      screen,
      browser,
      stateDirectory: parsed.data.stateDirectory,
      member: member.value,
    }
  }
  async function browserOf(ctx: Context, config: ReturnType<typeof parseConfig>) {
    const logger = ctx.logger('execution-host')
    if (config.browser === undefined) {
      logger.info('the browser facility is not offered: no host program is configured')
      offerNoBrowser(ctx)
      return {}
    }
    const clock = () => instantTextOf(ctx, 'execution-host')
    const parts = await sources.browser({
      executable: config.browser.executable,
      stateDirectory: config.stateDirectory,
      ...(config.browser.proxy === undefined ? {} : { proxy: config.browser.proxy }),
      clock,
      log: line => logger.info('%s', line),
    })
    if (parts === undefined) {
      logger.info('the browser facility is not offered')
      offerNoBrowser(ctx)
      return {}
    }
    return {
      browser: offerBrowser(ctx, {
        parts,
        processes: config.browser.processes,
        policy: {
          tabsPerTenant: config.browser.tabsPerTenant,
          readCharsMax: config.browser.readCharsMax,
        },
        clock,
        decisions: browserDecisionsFor(ctx),
      }),
    }
  }
  const plugin = defineRow({
    row: 'execution-host',
    implementation: 'real',
    swap: 'implementation',
    lifecycle: { kind: 'none' },
    manifest: { provides: [], injects: [executionEnvironmentKey], sameProviderGroup: null },
    plugin: {
      name: 'executionHost',
      inject: factory.inject,
      async apply(ctx: Context, value: unknown) {
        const config = parseConfig(value)
        const offered = config.screen ? await sources.screen() : null
        if (offered?.kind === 'absent')
          ctx
            .logger('execution-host')
            .info('the screen facility is not offered: %s', offered.reason)
        const devices: HostDevice[] = []
        if (offered?.kind === 'offered') devices.push(screenDevice(offered.backend))
        const browser = await browserOf(ctx, config)
        if ('browser' in browser && browser.browser !== undefined)
          devices.push(browserDevice(browser.browser))
        factory.apply(ctx, config.member, { devices })
        recordHostOffers(ctx, [
          'files',
          'command',
          'terminal',
          ...devices.map(device => device.key),
        ])
        countedAcrossWorkers(ctx, runtime)
        runtime.start(config.maintainIntervalMs)
      },
    },
  })
  plugin.inject = factory.inject
  return { plugin, parseConfig }
}
