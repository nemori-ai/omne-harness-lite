import type { Context } from '@deepseek-ai/cordis'
import type { HostDevice } from '@omne-harness/execution-environment-contract'

/** Where a device of the host comes from. The host row asks each in turn and knows none of them. */
export type HostDeviceSource = Readonly<{
  /** Its settings are the field of this name in the configuration of the host row. */
  name: string
  /** The settings it takes, or a `ConfigError`; `undefined` when the operator wrote none. */
  parse(value: unknown): unknown
  /** The device for as long as `ctx` lives; `undefined` when this machine or its operator has none. */
  open(
    ctx: Context,
    input: Readonly<{ settings: unknown; stateDirectory: string }>,
  ): Promise<HostDevice | undefined>
}>
