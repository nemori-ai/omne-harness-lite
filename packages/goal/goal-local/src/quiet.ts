/** How many changes this process had seen when it began the read that found nothing owed. Undefined: never found so. */
export type FoundQuiet = number | undefined

/** Whether the tenant may be passed over: nothing changed since before the read that found nothing owed. A read that ends late speaks of the time it began, not of now. */
export const staysQuiet = (found: FoundQuiet, changes: number): boolean => found === changes
