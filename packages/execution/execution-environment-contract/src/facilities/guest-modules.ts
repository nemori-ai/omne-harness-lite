/** One tenant's code: files whose digests were checked, and the module that is evaluated first. */
export type GuestUnit = Readonly<{
  key: string
  files: ReadonlyMap<string, Uint8Array>
  entry: string
}>

/** A function of a guest held by the host; the host calls it again through `call`. */
export class GuestFunction {
  readonly unit: string
  readonly ref: number
  constructor(unit: string, ref: number) {
    this.unit = unit
    this.ref = ref
  }
}

/** A call the domain ended at its time limit, or whose thread it terminated: whether the code did its work is not known. */
export class GuestCallEnded extends Error {
  readonly ended: 'timed-out' | 'terminated'
  constructor(ended: 'timed-out' | 'terminated', message: string) {
    super(message)
    this.name = 'GuestCallEnded'
    this.ended = ended
  }
}

export type GuestValue =
  | null
  | boolean
  | number
  | string
  | GuestFunction
  | Uint8Array
  | readonly GuestValue[]
  | Readonly<{ [key: string]: GuestValue }>

export type GuestData =
  | null
  | boolean
  | number
  | string
  | readonly GuestData[]
  | Readonly<{ [key: string]: GuestData }>

export type GuestHandle = Readonly<{ tenant: string; unit: string }>

export type GuestOutcome =
  | Readonly<{ kind: 'answered'; value: GuestValue }>
  | Readonly<{ kind: 'threw'; name: string; message: string }>
  | Readonly<{ kind: 'timed-out' }>
  | Readonly<{ kind: 'terminated' }>
  | Readonly<{ kind: 'closed' }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

export type GuestLoaded =
  | Readonly<{ kind: 'loaded'; handle: GuestHandle; exports: Readonly<Record<string, GuestValue>> }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

export type HostBridge = (port: string, method: string, input: GuestData) => Promise<GuestData>

export type GuestCallOptions = Readonly<{
  deadlineMs: number
  host: HostBridge
  ports?: Readonly<{ argument: number; field: string }>
}>

export type GuestLimits = Readonly<{
  loadMs: number
  memoryBytes: number
  stackBytes: number
  bridgeCalls: number
  bridgeBytes: number
  interruptGraceMs: number
  idleMs: number
}>

export type GuestReadiness =
  | Readonly<{ kind: 'ready' }>
  | Readonly<{ kind: 'unqualified'; reason: string }>

export interface GuestModules {
  describe(): GuestReadiness
  load(tenant: string, unit: GuestUnit): Promise<GuestLoaded>
  call(
    handle: GuestHandle,
    fn: GuestFunction,
    args: readonly GuestValue[],
    options: GuestCallOptions,
  ): Promise<GuestOutcome>
  unload(handle: GuestHandle): Promise<void>
}
