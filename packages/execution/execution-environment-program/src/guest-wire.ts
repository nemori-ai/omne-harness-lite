/** The messages between the host and the worker thread of one tenant; plain data, cloned on each side. */
export type Path = readonly (string | number)[]
export type Carried = Readonly<{
  json: string
  functions: readonly (readonly [Path, number])[]
  bytes?: readonly (readonly [Path, Uint8Array])[]
}>
export type Failure = Readonly<{ name: string; message: string }>
export type WorkerLimits = Readonly<{
  loadMs: number
  memoryBytes: number
  stackBytes: number
  bridgeCalls: number
  bridgeBytes: number
}>

export type ToWorker =
  | Readonly<{
      type: 'load'
      id: number
      unit: string
      files: readonly (readonly [string, Uint8Array])[]
      entry: string
    }>
  | Readonly<{
      type: 'call'
      id: number
      unit: string
      ref: number
      args: Carried
      deadline: number
      ports?: Readonly<{ argument: number; field: string }>
    }>
  | Readonly<{ type: 'answer'; id: number; seq: number; json: string; fault?: string }>
  | Readonly<{ type: 'unload'; id: number; unit: string }>

export type FromWorker =
  | Readonly<{ type: 'ready' }>
  | Readonly<{ type: 'loaded'; id: number; exports: Carried }>
  | Readonly<{ type: 'load-refused'; id: number; reason: string }>
  | Readonly<{
      type: 'bridge'
      id: number
      seq: number
      port: string
      method: string
      input: string
    }>
  | Readonly<{
      type: 'settled'
      id: number
      outcome:
        | Readonly<{ kind: 'answered'; value: Carried }>
        | (Readonly<{ kind: 'threw' }> & Failure)
        | Readonly<{ kind: 'timed-out' }>
        | Readonly<{ kind: 'closed' }>
        | Readonly<{ kind: 'unavailable'; reason: string }>
    }>
  | Readonly<{ type: 'unloaded'; id: number }>
