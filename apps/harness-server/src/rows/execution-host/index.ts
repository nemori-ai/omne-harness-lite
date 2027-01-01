import type { Context } from '@deepseek-ai/cordis'
import {
  createHostFilesPlugin,
  hostScreen,
} from '@omne-harness/execution-environment-host-local/cordis'
import { screenDevice, tenantScreenDevice } from '@omne-harness/execution-environment-host-local'
import type { HostDevice } from '@omne-harness/execution-environment-contract'
import { executionEnvironmentKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import { mediaKey, type MediaService } from '@omne-harness/media-cordis-contract/cordis'
import { ConfigError } from '../../config-schema.ts'
import { runTimeOf } from '../../entry/time.ts'
import type { HostFilesRuntime } from '../../host-files.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { defineRow } from '../../row.ts'
import { hostDeviceSources } from '../host-devices.ts'
import { parseExecutionHostRowConfig } from './config.ts'
import type { HostDeviceSource, OfferedDevice } from './device-source.ts'
import { recordHostOffers, recordSetAside } from './offers.ts'
import { textOfFile } from './text-of-file.ts'

export const hostFactoryBindings: Readonly<Record<string, string>> = {
  executionHost: 'execution-host',
}

export type ScreenChoice = Readonly<{ screen: () => ReturnType<typeof hostScreen> }>

export type HostSources = ScreenChoice & Readonly<{ devices: readonly HostDeviceSource[] }>

/** The screen backend and the devices of the system this process runs on; `front` is the server's front door. */
export const systemSources = (front: number): HostSources => ({
  screen: () => hostScreen(),
  devices: hostDeviceSources(front),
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

/** Files that are no text are read for a search by the converter engines of media, while media is there. */
function searchedByMedia(ctx: Context, runtime: HostFilesRuntime): void {
  ctx.inject([mediaKey], child => {
    child.effect(
      () =>
        runtime.domain.readingWith(textOfFile(child.get(mediaKey) as MediaService, runTimeOf(ctx))),
      'execution-host.text-of-file',
    )
  })
}

/** What a device pictures itself goes before the system's own: that one would show what the device leaves out. */
async function screenOf(
  ctx: Context,
  sources: HostSources,
  offered: readonly OfferedDevice[],
): Promise<HostDevice | undefined> {
  const [screens, ...others] = offered.flatMap(each => each.screens ?? [])
  if (others.length > 0)
    throw new ConfigError('invalid-config', 'more than one device of the host pictures the screens')
  if (screens !== undefined) return tenantScreenDevice(screens)
  const system = await sources.screen()
  if (system.kind === 'offered') return screenDevice(system.backend)
  ctx.logger('execution-host').info('the screen facility is not offered: %s', system.reason)
  return undefined
}

export function createExecutionHostBinding(runtime: HostFilesRuntime, sources: HostSources) {
  const factory = createHostFilesPlugin(runtime.domain)
  function parseConfig(value: unknown) {
    const parsed = parseExecutionHostRowConfig(value)
    const { maintainIntervalMs, screen, ...rest } = parsed
    const devices: Readonly<Record<string, unknown>> = Object.fromEntries(
      sources.devices.map(({ name, parse }) => [name, parse(parsed[name])]),
    )
    const memberInput = Object.fromEntries(
      Object.entries(rest).filter(([name]) => !(name in devices)),
    )
    const member = factory.Config['~standard'].validate(memberInput)
    if ('issues' in member)
      throw new ConfigError('invalid-config', 'invalid execution-host configuration')
    return {
      maintainIntervalMs,
      screen,
      devices,
      stateDirectory: parsed.stateDirectory,
      member: member.value,
    }
  }
  async function devicesOf(ctx: Context, config: ReturnType<typeof parseConfig>) {
    const offered: OfferedDevice[] = []
    for (const source of sources.devices) {
      const settings = config.devices[source.name]
      const each = await source.open(ctx, { settings, stateDirectory: config.stateDirectory })
      if (each !== undefined) offered.push(each)
    }
    const screen = config.screen ? await screenOf(ctx, sources, offered) : undefined
    return [...(screen === undefined ? [] : [screen]), ...offered.map(({ device }) => device)]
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
        const devices = await devicesOf(ctx, config)
        factory.apply(ctx, config.member, { devices })
        recordHostOffers(ctx, [
          'files',
          'command',
          'terminal',
          ...devices.map(device => device.key),
        ])
        recordSetAside(ctx, {
          stateDirectory: config.stateDirectory,
          ...config.member.overwritten,
        })
        countedAcrossWorkers(ctx, runtime)
        searchedByMedia(ctx, runtime)
        runtime.start(config.maintainIntervalMs)
      },
    },
  })
  plugin.inject = factory.inject
  return { plugin, parseConfig }
}
