import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { executionEnvironmentKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import {
  ExecutionEnvironmentRegistry,
  commandFacilityPlugin,
  filesFacilityPlugin,
  programFacilityPlugin,
  screenFacilityPlugin,
  terminalFacilityPlugin,
} from '@omne-harness/execution-environment-host-local/cordis'
import { hostSystem } from '@omne-harness/execution-environment-host-local'
import { createProgramProvider } from '@omne-harness/execution-environment-program'
import { defineRow } from '../../row.ts'
import { recordProgramOffer } from '../execution-host/offers.ts'
import { deviceFacilities } from '../host-facilities.ts'

const PROVIDER = { [executionEnvironmentKey]: { caller: 'provider' as const } }

export const executionEnvironmentRow = defineRow({
  row: 'execution-environment',
  implementation: 'real',
  swap: 'rerun',
  manifest: { provides: [executionEnvironmentKey], injects: [dynamisKey], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: ExecutionEnvironmentRegistry,
})

export const executionFilesRow = defineRow({
  row: 'execution-files',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [executionEnvironmentKey], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: filesFacilityPlugin,
})

export const executionCommandRow = defineRow({
  row: 'execution-command',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [executionEnvironmentKey], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'execution-command',
    inject: PROVIDER,
    Config: commandFacilityPlugin.Config,
    apply(ctx: Context) {
      commandFacilityPlugin.apply(ctx)
      terminalFacilityPlugin.apply(ctx)
      screenFacilityPlugin.apply(ctx)
      for (const facility of deviceFacilities) facility.apply(ctx)
    },
  },
})

/** HS-53: the restricted execution domain. Without this row no placement can run a program. */
export const executionProgramRow = defineRow({
  row: 'execution-program',
  implementation: 'real',
  swap: 'implementation',
  manifest: { provides: [], injects: [executionEnvironmentKey], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'execution-program',
    inject: PROVIDER,
    Config: programFacilityPlugin.Config,
    apply(ctx: Context) {
      programFacilityPlugin.apply(ctx)
      ctx.executionEnvironment.registerProvider(createProgramProvider({ platform: hostSystem() }))
      recordProgramOffer(ctx)
    },
  },
})
