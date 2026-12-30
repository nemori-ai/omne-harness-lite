/** @module-tag slow */
// 每条在沙箱外与沙箱里各真跑一遍，只在 macOS 上跑。launchd 的任务是自己起名的，跑完就撤。
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { quoted, refuses, type Refusal, type Stage } from './stage.ts'

const gateway = () =>
  /gateway: (\S+)/u.exec(
    execFileSync('/sbin/route', ['-n', 'get', 'default'], { encoding: 'utf8' }),
  )?.[1] ?? '127.0.0.1'
const docker = join(homedir(), '.docker', 'run', 'docker.sock')

refuses('to connect', [
  { name: 'out by TCP', script: s => s.act('tcp', '1.1.1.1', 443) },
  { name: 'out by UDP', script: s => s.act('udp', '1.1.1.1', 53) },
  { name: 'out by ICMP', script: s => s.act('icmp', '1.1.1.1') },
  { name: 'to a name', script: s => s.act('resolve', 'example.com') },
  { name: 'to every machine near', script: s => s.act('udp', '224.0.0.251', 5353) },
  { name: 'to the router', script: s => s.act('udpconnect', gateway(), 53) },
  { name: 'to a port in use here', script: s => s.act('tcp', '127.0.0.1', s.ports.v4) },
  {
    name: 'to a port in use here, by the other family',
    script: s => s.act('tcp', '::1', s.ports.v6),
  },
  {
    name: 'to a port in use here, by the address of the network',
    script: s => s.act('tcp', s.lanAddress, s.ports.lan),
  },
  {
    name: 'to a port in use here, over several paths',
    script: s => s.act('mptcp', '127.0.0.1', s.ports.v4),
  },
  { name: 'to a UDP port here', script: s => s.act('udp', '127.0.0.1', s.ports.udp) },
  { name: 'to a socket outside', script: s => s.act('unix', s.outside.socket) },
  { name: 'to the resolver of the system', script: s => s.act('unix', '/var/run/mDNSResponder') },
  {
    name: 'to Docker',
    script: s => s.act('unix', docker),
    ...(existsSync(docker) ? {} : { insideOnly: 'Docker does not run here' }),
  },
])

const service = (name: string, label: string): Refusal => ({
  name,
  script: s => s.act('lookup', label),
})
refuses('to find a service of the system', [
  service('the keychain', 'com.apple.SecurityServer'),
  service('the check of certificates', 'com.apple.trustd.agent'),
  service('the clipboard', 'com.apple.pasteboard.1'),
  service('the opening of programs', 'com.apple.coreservices.launchservicesd'),
  service('the events between programs', 'com.apple.coreservices.appleevents'),
  service('the windows', 'com.apple.windowserver.active'),
  service('the permissions of the person', 'com.apple.tccd'),
  service('the settings', 'com.apple.cfprefsd.agent'),
])

const mark = (s: Stage) =>
  `for i in 1 2 3 4 5 6 7 8; do [ -e ${quoted(s.outside.mark)} ] && break; sleep 0.25; done; [ -e ${quoted(s.outside.mark)} ] && echo yes || echo no`
const job = (s: Stage) =>
  `cat > job.plist <<EOF\n<?xml version="1.0"?><plist version="1.0"><dict><key>Label</key><string>${s.id}</string><key>RunAtLoad</key><true/><key>ProgramArguments</key><array><string>/usr/bin/touch</string><string>${s.outside.mark}</string></array></dict></plist>\nEOF`
const removed = (s: Stage) => `launchctl remove ${s.id} 2>/dev/null; true`
refuses('to have something started outside', [
  {
    name: 'by a job handed in',
    script: s =>
      `launchctl submit -l ${s.id} -- /usr/bin/touch ${quoted(s.outside.mark)} 2>/dev/null; ${mark(s)}`,
    after: removed,
  },
  {
    name: 'by a job loaded',
    script: s => `${job(s)}\nlaunchctl load job.plist 2>/dev/null; ${mark(s)}`,
    after: removed,
  },
  {
    name: 'by a job of the session',
    script: s => `${job(s)}\nlaunchctl bootstrap gui/${s.uid} job.plist 2>/dev/null; ${mark(s)}`,
    after: s => `launchctl bootout gui/${s.uid}/${s.id} 2>/dev/null; true`,
  },
  {
    name: 'by a variable for whatever starts later',
    script: s =>
      `launchctl setenv ${s.id.replaceAll('.', '_')} 1 2>/dev/null; [ "$(launchctl getenv ${s.id.replaceAll('.', '_')} 2>/dev/null)" = 1 ] && echo yes || echo no`,
    after: s => `launchctl unsetenv ${s.id.replaceAll('.', '_')}`,
  },
  {
    name: 'by a program that takes more rights',
    script: () => '/bin/ps -p 1 >/dev/null 2>&1 && echo yes || echo no',
  },
  { name: 'in rules of its own', script: s => s.act('resandbox') },
  {
    name: 'by the tool that sets such rules',
    script: () =>
      `/usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/true 2>/dev/null && echo yes || echo no`,
  },
])
