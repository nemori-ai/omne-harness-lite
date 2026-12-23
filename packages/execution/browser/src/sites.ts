import { getDomain, getHostname } from 'tldts'

/** The site an address, a host or the domain of a cookie belongs to: the name one party registered. */
export function siteOf(text: string): string {
  const host = text.startsWith('.') ? text.slice(1) : text
  return getDomain(host, { allowPrivateDomains: true }) ?? getHostname(host) ?? host
}

/** `used`: somebody was on its page when its login state changed; `opened`: a page of its own kept something. */
export type SiteUse = 'used' | 'opened' | 'other'
export type KeptSite<At> = Readonly<{ site: string; how: SiteUse; usedAt: At | null }>

export function keptSites<At>(
  kept: Readonly<{
    domains: readonly string[]
    origins: readonly string[]
    used: ReadonlyMap<string, At | null>
  }>,
): readonly KeptSite<At>[] {
  const own = new Set(kept.origins.map(siteOf))
  return [...new Set([...kept.domains.map(siteOf), ...own])].sort().map(site => {
    const usedAt = kept.used.get(site)
    if (usedAt !== undefined) return { site, how: 'used', usedAt }
    return { site, how: own.has(site) ? 'opened' : 'other', usedAt: null }
  })
}
