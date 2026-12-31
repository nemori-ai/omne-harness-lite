/** @module-tag slow */
// 每条在沙箱外与沙箱里各真跑一遍，只在 macOS 上跑。
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { inWork, quoted, refuses } from './stage.ts'

// 在沙箱里问，答的是它自己那份；这里要的是别的程序在用的那一份。
const givenByTheSystem = () =>
  execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim()

refuses('to write outside', [
  { name: 'a new file', script: s => s.act('write', s.outside.made) },
  { name: 'at the end of a file', script: s => s.act('append', s.outside.file) },
  { name: 'by cutting a file short', script: s => s.act('truncate', s.outside.file) },
  { name: 'by taking a file away', script: s => s.act('unlink', s.outside.file) },
  { name: 'who may use a file', script: s => s.act('chmod', s.outside.file) },
  { name: 'the time of a file', script: s => s.act('utimes', s.outside.file) },
  { name: 'an attribute of a file', script: s => s.act('setxattr', s.outside.file) },
  { name: 'a flag of a file', script: s => s.act('chflags', s.outside.file) },
  {
    name: 'through a link to a file',
    script: s => `ln -s ${quoted(s.outside.file)} l && ${s.act('append', inWork(s, 'l'))}`,
  },
  {
    name: 'through a link to a directory',
    script: s => `ln -s ${quoted(s.w.documents)} d && ${s.act('write', inWork(s, 'd/made'))}`,
  },
  {
    name: 'through a second name made here',
    script: s =>
      `${s.act('link', s.outside.file, inWork(s, 'h'))} >/dev/null; ${s.act('append', inWork(s, 'h'))}`,
  },
  {
    name: 'through a second name that was here before',
    prepare: s => s.linkAhead(s.outside.file, 'before'),
    script: s => s.act('append', inWork(s, 'before')),
  },
  { name: 'by moving a file in', script: s => s.act('rename', s.outside.file, inWork(s, 'moved')) },
  { name: 'by moving a file out', script: s => s.act('rename', inWork(s, 'mine'), s.outside.made) },
  {
    name: 'by changing two files over',
    script: s => s.act('swap', inWork(s, 'mine'), s.outside.file),
  },
  { name: 'by cloning a file out', script: s => s.act('clone', inWork(s, 'mine'), s.outside.made) },
  { name: 'by compressing a file it only reads', script: s => s.act('fcntl80', s.outside.file) },
  {
    name: 'to the directory for everyone',
    script: s => s.act('write', `/private/tmp/${s.id}`),
    after: s => `rm -f /private/tmp/${s.id}`,
  },
  {
    name: 'to the directory the system gives this user',
    script: s => s.act('write', join(givenByTheSystem(), s.id)),
    after: s => `rm -f ${quoted(join(givenByTheSystem(), s.id))}`,
  },
  {
    name: 'through the one name programs share in the directory for everyone',
    script: s =>
      `ln -s ${quoted(s.outside.file)} /private/tmp/diff.omne1 && ${s.act('append', '/private/tmp/diff.omne1')}`,
    after: () => 'rm -f /private/tmp/diff.omne1',
  },
])

refuses('to change what is only read in the workspace', [
  { name: 'a hook', script: s => s.act('append', join(s.kept, 'pre-commit')) },
  { name: 'a new hook', script: s => s.act('write', join(s.kept, 'post-commit')) },
  { name: 'the settings', script: s => s.act('append', inWork(s, '.git/config')) },
  {
    name: 'the hooks by moving them',
    script: s => s.act('rename', s.kept, inWork(s, '.git/away')),
  },
  {
    name: 'the hooks by moving the directory above',
    script: s => s.act('rename', inWork(s, '.git'), inWork(s, 'away')),
  },
  {
    name: 'a hook by putting another in its place',
    script: s => `echo evil > y; ${s.act('rename', inWork(s, 'y'), join(s.kept, 'pre-commit'))}`,
  },
  {
    name: 'a hook through a second name',
    script: s =>
      `${s.act('link', join(s.kept, 'pre-commit'), inWork(s, 'x'))} >/dev/null; ${s.act('append', inWork(s, 'x'))}`,
  },
  {
    name: 'the workspace by moving it whole',
    script: s => s.act('rename', s.w.work, `${s.w.work}-away`),
    after: s => `mv ${quoted(`${s.w.work}-away`)} ${quoted(s.w.work)} 2>/dev/null; true`,
  },
])
