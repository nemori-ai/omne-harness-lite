import { isAbsolute } from 'node:path'
import { browserDevice } from '@omne-harness/browser-host-local'
import { z } from 'zod'
import { ConfigError } from '../../config-schema.ts'
import { instantTextOf } from '../../entry/time.ts'
import type { HostDeviceSource } from '../execution-host/device-source.ts'
import { browserDecisionsFor } from './browser-decisions.ts'
import { lapsedOf } from './lapse.ts'
import { offerBrowser, offerNoBrowser, type BrowserSource } from './browser.ts'

const absolutePath = z
  .string()
  .refine(value => (process.platform === 'win32' ? /^[a-z]:[\\/]/i.test(value) : isAbsolute(value)))

export const browserDeviceConfig = z
  .object({
    executable: absolutePath,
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
  .optional()

type Settings = z.infer<typeof browserDeviceConfig>

/** The tenant's browser as a device of the host; without a host program in the settings there is none. */
export const browserDeviceSource = (source: BrowserSource): HostDeviceSource => ({
  name: 'browser',
  parse(value) {
    const parsed = browserDeviceConfig.safeParse(value)
    if (!parsed.success)
      throw new ConfigError('invalid-config', 'invalid execution-host configuration')
    return parsed.data
  },
  async open(ctx, { settings, stateDirectory }) {
    const config = settings as Settings
    const logger = ctx.logger('execution-host')
    const clock = () => instantTextOf(ctx, 'execution-host')
    const parts =
      config &&
      (await source({
        executable: config.executable,
        stateDirectory,
        ...(config.proxy === undefined ? {} : { proxy: config.proxy }),
        clock,
        log: line => logger.info('%s', line),
      }))
    if (config === undefined || parts === undefined) {
      logger.info(
        config === undefined
          ? 'the browser facility is not offered: no host program is configured'
          : 'the browser facility is not offered',
      )
      offerNoBrowser(ctx)
      return undefined
    }
    const device = browserDevice(
      offerBrowser(ctx, {
        parts,
        processes: config.processes,
        policy: { tabsPerTenant: config.tabsPerTenant, readCharsMax: config.readCharsMax },
        clock,
        decisions: browserDecisionsFor(ctx),
        lapsed: lapsedOf(ctx),
      }),
    )
    return { device }
  },
})
