import type { HeldDirectory } from './content-swap/held-directory.ts'

/** Called only with the directory the original operation went by. No name for it changes no result. */
export async function openFileDirectory(
  directory: HeldDirectory,
  observe?: true,
): Promise<{ verifiedDirectories?: string[] }> {
  if (!observe) return {}
  const at = await directory.whereabouts()
  return at?.isExact ? { verifiedDirectories: [at.path] } : {}
}

export async function openDirectories(held: Iterable<HeldDirectory>, observe?: true) {
  const directories = new Set<string>()
  if (observe) {
    for (const each of held) {
      const proof = await openFileDirectory(each, observe)
      for (const directory of proof.verifiedDirectories ?? []) directories.add(directory)
    }
  }
  return directories.size ? { verifiedDirectories: [...directories].sort() } : {}
}
