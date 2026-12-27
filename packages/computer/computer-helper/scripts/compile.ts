import { execFileSync } from 'node:child_process'

/** The first system it all runs on. Left to itself the compiler takes the one it runs on. */
export const SYSTEM = '14.0'

const ARCH = process.arch === 'arm64' ? 'arm64' : 'x86_64'

export function compile(sources: readonly string[], executable: string, header?: string): void {
  const bridged = header === undefined ? [] : ['-import-objc-header', header]
  execFileSync(
    'xcrun',
    [
      'swiftc',
      '-O',
      '-target',
      `${ARCH}-apple-macos${SYSTEM}`,
      ...bridged,
      ...sources,
      '-o',
      executable,
    ],
    { stdio: 'inherit' },
  )
}
