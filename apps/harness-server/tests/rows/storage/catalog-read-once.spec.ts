import { describe, expect, it } from 'vitest'
import { loadProductionRelease, type ToolRelease } from '../../../src/entry/tool-release.ts'
import { catalogReadOnce } from '../../../src/rows/storage/production-catalog.ts'

const UNTRUSTED: ToolRelease = Object.freeze({ kind: 'unavailable', diagnostic: 'not this time' })

function reader(answers: readonly (ToolRelease | Error)[]) {
  let reads = 0
  const read = async (): Promise<ToolRelease> => {
    const answer = answers[Math.min(reads, answers.length - 1)] as ToolRelease | Error
    reads += 1
    if (answer instanceof Error) throw answer
    return answer
  }
  return { read, reads: () => reads }
}

describe('the catalogue of the running code', () => {
  it('reads a trusted release once: every later asker gets the catalogue of that read', async () => {
    const trusted = await loadProductionRelease()
    if (trusted.kind !== 'trusted') throw new Error(JSON.stringify(trusted))
    const release = reader([trusted])
    const catalog = catalogReadOnce(release.read)
    const first = await catalog()
    expect(await catalog()).toBe(first)
    expect(await catalog()).toBe(first)
    expect(release.reads()).toBe(1)
    expect(first.participants.length).toBeGreaterThan(
      (await catalogReadOnce(reader([UNTRUSTED]).read)()).participants.length,
    )
  })

  it('reads the release again every time while the release is not trusted, with the same catalogue each time', async () => {
    const release = reader([UNTRUSTED])
    const catalog = catalogReadOnce(release.read)
    const first = await catalog()
    const second = await catalog()
    expect(release.reads()).toBe(2)
    expect(second).toEqual(first)
    expect(first.participants.length).toBeGreaterThan(0)
  })

  it('reads the release again after a read that threw, and gives the failure to the one who asked', async () => {
    const release = reader([new Error('unreadable'), UNTRUSTED])
    const catalog = catalogReadOnce(release.read)
    await expect(catalog()).rejects.toThrow('unreadable')
    expect((await catalog()).participants.length).toBeGreaterThan(0)
    expect(release.reads()).toBe(2)
  })

  it('gives askers that come while a read is under way that one read', async () => {
    const release = reader([UNTRUSTED])
    const catalog = catalogReadOnce(release.read)
    const [one, two] = await Promise.all([catalog(), catalog()])
    expect(release.reads()).toBe(1)
    expect(two).toBe(one)
  })
})
