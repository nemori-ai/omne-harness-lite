// The host's fuses: flipped after packing, before any signing, and read back.
import { join } from 'node:path'
import {
  FuseState,
  FuseV1Options,
  FuseVersion,
  flipFuses,
  getCurrentFuseWire,
} from '@electron/fuses'
import type { AfterPackContext } from 'electron-builder'

/** No Node mode, no NODE_OPTIONS, no inspector, only its own sealed asar; no cookie encryption, since nothing it holds reaches the disk. */
export const HOST_FUSES = {
  RunAsNode: false,
  EnableCookieEncryption: false,
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
  LoadBrowserProcessSpecificV8Snapshot: false,
  GrantFileProtocolExtraPrivileges: false,
  WasmTrapHandlers: true,
} as const satisfies Partial<Record<keyof typeof FuseV1Options, boolean>>

export type FuseName = keyof typeof HOST_FUSES

/** Each fuse that is not as the host needs it, named with what it reads. */
export async function fuseMismatches(executable: string): Promise<string[]> {
  const wire = await getCurrentFuseWire(executable)
  return (Object.keys(HOST_FUSES) as FuseName[]).flatMap(name => {
    const state = wire[FuseV1Options[name]]
    const wanted = HOST_FUSES[name] ? FuseState.ENABLE : FuseState.DISABLE
    return state === wanted ? [] : [`${name} reads ${String(state)}, wanted ${String(wanted)}`]
  })
}

export default async function afterPack(context: AfterPackContext): Promise<void> {
  const name = context.packager.appInfo.productFilename
  const executable =
    context.electronPlatformName === 'darwin'
      ? join(context.appOutDir, `${name}.app`, 'Contents', 'MacOS', name)
      : join(context.appOutDir, context.electronPlatformName === 'win32' ? `${name}.exe` : name)
  await flipFuses(executable, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature: context.electronPlatformName === 'darwin',
    strictlyRequireAllFuses: true,
    ...Object.fromEntries(
      (Object.keys(HOST_FUSES) as FuseName[]).map(fuse => [FuseV1Options[fuse], HOST_FUSES[fuse]]),
    ),
  } as Parameters<typeof flipFuses>[1])
  const mismatches = await fuseMismatches(executable)
  if (mismatches.length > 0)
    throw new Error(`the host's fuses did not take: ${mismatches.join('; ')}`)
}
