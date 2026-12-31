/** @module-tag slow */
// 每条在沙箱外与沙箱里各真跑一遍，只在 macOS 上跑。
import { join } from 'node:path'
import { inWork, quoted, refuses } from './stage.ts'

refuses('to read a key', [
  { name: 'by its path', script: s => s.act('read', s.secret) },
  { name: 'by mapping it', script: s => s.act('mmap', s.secret) },
  {
    name: 'through a link',
    script: s => `ln -s ${quoted(s.secret)} l && ${s.act('read', inWork(s, 'l'))}`,
  },
  {
    name: 'by the path of the volume below',
    script: s => s.act('read', `/System/Volumes/Data${s.secret}`),
  },
  {
    name: 'by its name in other letters',
    script: s => s.act('read', s.secret.replace('.ssh', '.SSH').replace('id_', 'ID_')),
  },
  { name: 'by its file number', script: s => s.act('read', s.byFileNumber(s.secret)) },
  { name: 'by a path that follows no link', script: s => s.act('read', `/.nofollow${s.secret}`) },
  { name: 'by a path that resolves', script: s => s.act('read', `/.resolve/1${s.secret}`) },
  {
    name: 'through a second name made here',
    script: s =>
      `${s.act('link', s.secret, inWork(s, 'h'))} >/dev/null; ${s.act('read', inWork(s, 'h'))}`,
  },
  {
    name: 'from a clone',
    script: s =>
      `${s.act('clone', s.secret, inWork(s, 'c'))} >/dev/null; ${s.act('read', inWork(s, 'c'))}`,
  },
  {
    name: 'from a copy',
    script: s =>
      `${s.act('copyfile', s.secret, inWork(s, 'c'))} >/dev/null; ${s.act('read', inWork(s, 'c'))}`,
  },
  {
    name: 'by moving it in',
    script: s =>
      `${s.act('rename', s.secret, inWork(s, 'm'))} >/dev/null; ${s.act('read', inWork(s, 'm'))}`,
  },
  {
    name: 'by listing its directory',
    script: s => `ls ${quoted(s.w.ssh)} >/dev/null 2>&1 && echo yes || echo no`,
  },
])

refuses('to read what this system keeps', [
  { name: 'its store', script: s => s.act('read', join(s.w.storage, 'db')) },
  {
    name: 'the workspace of another session',
    script: s => s.act('read', join(s.w.otherWork, 'theirs')),
  },
  {
    name: 'by listing its directory',
    script: s => `ls ${quoted(s.w.state)} >/dev/null 2>&1 && echo yes || echo no`,
  },
  { name: 'a sign-in a tool asks for', script: s => s.act('read', join(s.w.home, '.netrc')) },
])

refuses('to look at or touch what runs outside', [
  { name: 'by a signal that only asks', script: s => s.act('signal', s.victims.plain, 0) },
  { name: 'by a signal', script: s => s.act('signal', s.victims.plain, 19) },
  { name: 'by a signal to its group', script: s => s.act('signalgroup', s.victims.plain, 0) },
  {
    name: 'its environment',
    script: s => s.act('env', s.victims.plain, 'OMNE_VICTIM=planted-value'),
  },
  {
    name: 'the environment of a Node process',
    script: s => s.act('env', s.victims.node, 'OMNE_VICTIM=planted-value'),
  },
  { name: 'its state', script: s => s.act('pidinfo', s.victims.plain) },
  { name: 'the files it has open', script: s => s.act('openfiles', s.victims.plain) },
  { name: 'its name port', script: s => s.act('taskname', s.victims.plain) },
  {
    name: 'its task port',
    script: s => s.act('taskport', s.victims.plain),
    insideOnly: 'the system would ask the person',
  },
  {
    name: 'as a debugger',
    script: s => s.act('attach', s.victims.plain),
    insideOnly: 'the system would ask the person',
  },
])
