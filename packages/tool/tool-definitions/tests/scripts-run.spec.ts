import { describe, expect, it } from 'vitest'
import { remotesUsedBy, scriptsRunBy } from '../src/index.ts'

const file = (named: string, path: string | null = `/w/${named.replace(/^\.\//u, '')}`) => ({
  kind: 'file',
  named,
  path,
})
const entry = (name: string, more = {}) => ({
  kind: 'package',
  name,
  cwd: '/w',
  isSure: true,
  ...more,
})
const make = (more = {}) => ({ kind: 'make', targets: [], file: null, cwd: '/w', ...more })

describe('the scripts a command line runs', () => {
  it.each([
    ['./deploy.sh --prod', [file('./deploy.sh')]],
    ['cd ops && ./deploy.sh', [file('./deploy.sh', '/w/ops/deploy.sh')]],
    ['cd "$X" && ./deploy.sh', [file('./deploy.sh', null)]],
    ['cd "$X" && /w/a.sh', [file('/w/a.sh', '/w/a.sh')]],
    ['bash -eux tools/x.sh a b', [file('tools/x.sh')]],
    ['bash -o pipefail x.sh', [file('x.sh')]],
    ['sudo -n env A=1 sh x.sh', [file('x.sh')]],
    ['timeout 5 ./a.sh; . ./b.sh', [file('./a.sh'), file('./b.sh')]],
    ['source ~/x.sh', [file('~/x.sh', '/home/me/x.sh')]],
    ['bash "$F"', [file('(a name worked out as it runs)', null)]],
    ['python3 -u a.py --x', [file('a.py')]],
    ['node --import ./hook.mjs a.mjs', [file('a.mjs')]],
    ['deno run a.ts', [file('a.ts')]],
    ['bun run build', [entry('build')]],
    ['npm run -s build', [entry('build')]],
    ['npm test', [entry('test')]],
    ['pnpm -C app run build', [entry('build', { cwd: '/w/app' })]],
    ['pnpm --filter x run build', [entry('build', { cwd: null })]],
    ['pnpm release', [entry('release', { isSure: false })]],
    ['make -C sub deploy A=1', [make({ targets: ['deploy'], cwd: '/w/sub' })]],
    ['make -f x.mk', [make({ file: 'x.mk' })]],
    ['just ship', [make({ targets: ['ship'] })]],
  ])('%s', (script, runs) => {
    expect(scriptsRunBy(script, '/w', '/home/me')).toEqual(runs)
  })

  it.each([
    'ls -la && git status',
    '/usr/bin/git push',
    './node_modules/.bin/tsc -b',
    'bash -c "rm x"',
    'zsh -lc "ls"',
    'python3 -c "print(1)"',
    'python3 -m http.server',
    'node -e "1"',
    'python3 - < x',
    'npm install left-pad',
    'pnpm install',
    'npm',
  ])('are none in %s: all it does stands in the line, or is an installed program', script => {
    expect(scriptsRunBy(script, '/w')).toEqual([])
  })

  it('are not known where the line uses what this does not read', () => {
    expect(scriptsRunBy('./$(cat name).sh', '/w')).toBeUndefined()
  })
})

it('the remotes git goes to by a name, each with the directory it is looked up in', () => {
  const used = (script: string) => remotesUsedBy(script, '/w')
  expect(used('git push origin HEAD:main')).toEqual([{ name: 'origin', cwd: '/w' }])
  expect(used('git -C sub push --force up main')).toEqual([{ name: 'up', cwd: '/w/sub' }])
  expect(used('git push')).toEqual([{ name: null, cwd: '/w' }])
  expect(used('git fetch origin; git status; echo git push x')).toEqual([
    { name: 'origin', cwd: '/w' },
  ])
  expect(used('git push git@github.com:me/x.git main')).toEqual([])
  expect(used('$(x)')).toEqual([])
})
