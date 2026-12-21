import { refusalAtStart } from '../src/start.ts'

let bad = false
let steps = 0

export const doStart = (
  debugPort: boolean,
  pipe: boolean,
  channel: boolean,
  dataDirectory: 0 | 1 | 2,
) => {
  if (steps >= 5) return
  steps += 1
  const data = dataDirectory === 0 ? '' : dataDirectory === 1 ? '/tmp/omne' : 'relative/path'
  const refusal = refusalAtStart({
    hasSwitch: name =>
      name === 'remote-debugging-port'
        ? debugPort
        : name === 'remote-debugging-pipe'
          ? pipe
          : false,
    switchValue: name => (name === 'omne-host-data' ? data : ''),
    channel,
  })
  if (debugPort) {
    if (refusal !== 'debugPort') bad = true
    return
  }
  if (!pipe) {
    if (refusal !== 'noPipe') bad = true
    return
  }
  if (!channel) {
    if (refusal !== 'noChannel') bad = true
    return
  }
  if (dataDirectory !== 1) {
    if (refusal !== 'noDataDirectory') bad = true
    return
  }
  if (refusal !== undefined) bad = true
}

export const invStartRefusalsFollowTheirOrder = () => !bad
