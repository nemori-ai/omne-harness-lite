/** The code the release bundle was built from, by the digest of the release tools' artifacts; none runs from the bundle here. */
export const bundledRelease: string | null = null

/** A module of the installation by its name, as this process runs it. The bundle has its own in place of this file: it
 * names the modules built into it, so nothing asked for by name is loaded a second time from its own file. */
export const installed = (specifier: string): Promise<unknown> => import(specifier)
