import {
  COMPILE_FLAGS,
  nativeProgram,
  type NativeProgramSource,
} from '@omne-harness/execution-environment-host-local'
import { LAUNCHER_SOURCE, PROBE_SOURCE } from './native-source.ts'

export { COMPILE_FLAGS }

const LAUNCHER = { name: 'omne-confine', source: LAUNCHER_SOURCE }
const PROBE = { name: 'omne-confine-probe', source: PROBE_SOURCE }
export const MACOS_PROGRAMS = [LAUNCHER, PROBE] as const

const carried = new URL('../macos-programs/', import.meta.url)
const made = ({ name, source }: typeof LAUNCHER): NativeProgramSource =>
  nativeProgram(name, source, 'omne-confine', carried)

export const launcherProgram = made(LAUNCHER)
export const probeProgram = made(PROBE)
