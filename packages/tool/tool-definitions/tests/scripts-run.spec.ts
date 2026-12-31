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

  it.each([
    ['bash a.sh && echo "at $(date)"', [file('a.sh')]],
    ['x=$(bash a.sh); echo "$x"', [file('a.sh')]],
    ['echo "`sh a.sh`"', [file('a.sh')]],
    ['echo "$(echo "$(sh a.sh)")" && sh b.sh', [file('b.sh'), file('a.sh')]],
    ['(cd ops && sh a.sh); sh b.sh', [file('b.sh'), file('a.sh', '/w/ops/a.sh')]],
    ['cd ops && x=$(sh a.sh)', [file('a.sh', null)]],
    ['{ sh a.sh; } > out', [file('a.sh')]],
    ['f() { sh a.sh; }; f', [file('a.sh')]],
    ['diff <(sh a.sh) b', [file('a.sh')]],
    ['echo $((1 + 2)) && sh a.sh', [file('a.sh')]],
    ["cat > b.md <<'E'\nrun $(sh no.sh) or sh no.sh )\nE\nsh a.sh", [file('a.sh')]],
    ['cat <<-E\n\t$(sh a.sh)\n\tE', [file('a.sh')]],
    ['bash <<E\nsh a.sh\nE', [file('a.sh')]],
    [`x=$(echo ")" '(' ; sh a.sh)`, [file('a.sh')]],
    ['x=$(echo \\) ; sh a.sh)', [file('a.sh')]],
    ['x=$( (cd b; sh c.sh); sh a.sh)', [file('a.sh'), file('c.sh', '/w/b/c.sh')]],
    ['cat <<"E F"\nsh no.sh\nE F\nsh a.sh', [file('a.sh')]],
    ['/bin/zsh -e -x <<E\nsh a.sh\nE', [file('a.sh')]],
    ['publish <<E\nsh no.sh\nE', []],
    ['echo "<<E" && sh a.sh', [file('a.sh')]],
    ['cat <<A <<B\n1\nA\n2\nB\nsh a.sh', [file('a.sh')]],
    ['echo "# $(sh a.sh)"', [file('a.sh')]],
    ['echo a#b; sh a.sh', [file('a.sh')]],
    ["python3 - <<'E'\nprint('sh a.sh')\nE", []],
    ['./$(cat name).sh', [file('(a name worked out as it runs)', null)]],
    ["echo '$(sh no.sh) (sh no.sh)' \\$x", []],
    ['D=$HOME/x P="a $B/c" && ls', []],
    ['A="x y $(sh a.sh)" sh b.sh', [file('b.sh'), file('a.sh')]],
    ["sh a.sh # don't", [file('a.sh')]],
    ['git log --format="%h (%an)"', []],
  ])('are found where one command stands in another: %s', (line, runs) => {
    expect(scriptsRunBy(line, '/w', '/home/me')).toEqual(runs)
  })

  const UNTOLD = [file('(what this line runs could not be told)', null)]
  it.each([
    'case $x in a) sh a.sh;; esac',
    'case $x in a) ./a;; esac',
    'case $x in a) npm run a;; esac',
    'echo $(sh a.sh',
    'echo "x; sh a.sh',
    'echo $((1 + ; sh a.sh',
    'cat <<E; sh a.sh\nno end',
  ])('are told as not known where the line is not read and looks as if it runs one: %s', line => {
    expect(scriptsRunBy(line, '/w', '/home/me')).toEqual(UNTOLD)
  })

  it('are none where the line is not read and nothing in it looks like one', () => {
    for (const line of ['case $x in a) ls;; esac', "case $x in a) python3 -c 'x';; esac"])
      expect(scriptsRunBy(line, '/w', '/home/me')).toEqual([])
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

it('the remotes of a line that is not read are named, and where they stand is not known', () => {
  const inner = 'git push origin a && test "$(git rev-parse a)" = b'
  expect(remotesUsedBy(inner, '/w', '/home/me')).toEqual([{ name: 'origin', cwd: '/w' }])
  const line = 'case $x in a) git push -u evil a;; b) git fetch;; esac'
  expect(remotesUsedBy(line, '/w', '/home/me')).toEqual([
    { name: 'evil', cwd: null },
    { name: null, cwd: null },
  ])
})

it('a long line is read in a blink', () => {
  const line = `${'{ a "$(b)" (c); } # x\n'.repeat(3000)}sh a.sh`
  const began = performance.now()
  expect(scriptsRunBy(line, '/w')).toContainEqual(file('a.sh'))
  expect(performance.now() - began).toBeLessThan(2000)
})

it('what stands deeper than anyone writes is told as not known', () => {
  const line = `${'$('.repeat(20)}sh a.sh${')'.repeat(20)}`
  const runs = scriptsRunBy(line, '/w')
  expect(runs).not.toContainEqual(file('a.sh'))
  expect(runs.at(-1)).toEqual(file('(what this line runs could not be told)', null))
})
