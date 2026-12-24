import { isAbsolute } from 'node:path'
import { independentSettingsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import {
  desktopDevice,
  desktopPrerequisites,
  desktopScreen,
  openDesktop,
} from '@omne-harness/computer-host-local'
import { z } from 'zod'
import { ConfigError } from '../../config-schema.ts'
import { instantTextOf } from '../../entry/time.ts'
import type { HostDeviceSource } from '../execution-host/device-source.ts'
import { tellingOf } from './agent-notices.ts'
import { offerDesktop } from './holder.ts'
import { keepOutDefinition, tenantSaysOf } from './tenant-says.ts'
import { windowAccountsOf } from './window-account.ts'

const exclusion = z.strictObject({
  what: z.union([
    z.strictObject({ app: z.string().min(1) }),
    z.strictObject({ opens: z.literal('web-addresses') }),
  ]),
  words: z.string().min(1).nullable(),
})

export const computerDeviceConfig = z
  .strictObject({
    /** The app of the native helper. */
    helper: z.string().refine(value => isAbsolute(value)),
    /** Where the helper keeps a stop of the person that nobody else has written down; one place for the machine. */
    stopped: z
      .string()
      .refine(value => isAbsolute(value))
      .optional(),
    /** The tenant the desktop of this machine is for; without one, the only tenant there is. */
    tenant: z.string().min(1).optional(),
    /** What the assembly keeps the agent from, each with what to do instead. */
    exclusions: z.array(exclusion).default([]),
  })
  .optional()

type Settings = z.infer<typeof computerDeviceConfig>

/** The desktop as a device of the host; without a helper in the settings there is none. */
export const computerDeviceSource: HostDeviceSource = {
  name: 'computer',
  parse(value) {
    const parsed = computerDeviceConfig.safeParse(value)
    if (!parsed.success)
      throw new ConfigError('invalid-config', 'invalid execution-host configuration')
    return parsed.data
  },
  async open(ctx, { settings }) {
    const config = settings as Settings
    const logger = ctx.logger('computer')
    if (config === undefined) {
      logger.info('the desktop facility is not offered: no helper is configured')
      return undefined
    }
    const log = (line: string) => logger.info('%s', line)
    const holder = offerDesktop(ctx, {
      open: () =>
        openDesktop({
          app: config.helper,
          ...(config.stopped === undefined ? {} : { box: config.stopped }),
          log,
        }),
      account: windowAccountsOf(ctx),
      tell: tellingOf(ctx),
      tenant: config.tenant,
      given: config.exclusions.map(each => ({ ...each, by: 'assembly' })),
      says: tenantSaysOf(ctx),
      clock: () => instantTextOf(ctx, 'computer'),
    })
    ctx.plugin(independentSettingsPlugin('computer-keep-out-settings', keepOutDefinition))
    const prerequisites = () => desktopPrerequisites(config.helper)
    const device = desktopDevice(holder, prerequisites)
    // Where the helper cannot run, the pictures of the system stay as they are.
    return (await prerequisites()) === 'satisfied'
      ? { device, screens: { of: tenant => desktopScreen(holder, tenant), prerequisites } }
      : { device }
  },
}
