/** The tenant the deployment names, else the only one there is; once told it stays, whoever comes later. */
export function desktopOwner(
  named: string | undefined,
  tenants: () => Promise<readonly string[]>,
): () => Promise<string | undefined> {
  let owner = named
  return async () => {
    if (owner === undefined) {
      const [first, ...others] = await tenants()
      if (others.length === 0) owner ??= first
    }
    return owner
  }
}
