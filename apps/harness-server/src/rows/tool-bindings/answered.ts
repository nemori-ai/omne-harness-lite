/** A service of the tree taken at a call answers instead of throwing: the tool sees only answers. */
export const answered = <T>(work: () => Promise<T>, otherwise: T): Promise<T> =>
  Promise.resolve()
    .then(work)
    .catch(() => otherwise)
