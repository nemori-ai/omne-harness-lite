import { describe, expect, it } from 'vitest'
import { SqliteStorageServicePlugin } from '../src/cordis.ts'
import { defaultConfig } from './support.ts'

type Judged = Readonly<{ issues?: readonly { message: string }[]; value?: unknown }>
type Validating = Readonly<{ Config: { '~standard': { validate(value: unknown): Judged } } }>

const judge = (value: unknown): Judged =>
  (SqliteStorageServicePlugin as unknown as Validating).Config['~standard'].validate(value)
const refused = (value: unknown): string[] =>
  (judge(value).issues ?? []).map(issue => issue.message)

const SOCKET = '/state/run/storage.sock'
const local = defaultConfig('/state/storage')

describe('the configuration of a storage that asks the storage service', () => {
  it('needs the socket of the storage service, as a name that is not empty', () => {
    const socket = ['socket must name the storage service socket']
    expect(refused(undefined)).toEqual(socket)
    expect(refused({})).toEqual(socket)
    expect(refused({ socket: '' })).toEqual(socket)
    expect(refused({ socket: 7 })).toEqual(socket)
  })

  it('takes a holder only as a name that is not empty', () => {
    const holder = ['holder must name what this process holds domains as']
    expect(refused({ socket: SOCKET, holder: '' })).toEqual(holder)
    expect(refused({ socket: SOCKET, holder: 7 })).toEqual(holder)
  })

  it('judges the storage it keeps itself by the rules of the provider, and needs a holder for it', () => {
    expect(
      refused({ socket: SOCKET, holder: 'worker-1', local: { ...local, lockWaitMs: 0 } }),
    ).toEqual(['local.lockWaitMs: must be a finite positive integer'])
    expect(refused({ socket: SOCKET, local })).toEqual(['local needs the holder name'])
  })

  it('takes the limit its Workers start at only as a whole number above none, and only beside the storage it keeps', () => {
    const limit = [
      'workerLimit must be a whole number of Workers, with the storage this process keeps',
    ]
    const kept = { socket: SOCKET, holder: 'worker-1', local }
    expect(refused({ ...kept, workerLimit: 0 })).toEqual(limit)
    expect(refused({ ...kept, workerLimit: 2.5 })).toEqual(limit)
    expect(refused({ ...kept, workerLimit: '5' })).toEqual(limit)
    expect(refused({ socket: SOCKET, holder: 'worker-1', workerLimit: 5 })).toEqual(limit)
    expect(judge({ ...kept, workerLimit: 5 })).toEqual({ value: { ...kept, workerLimit: 5 } })
    expect(judge(kept)).toStrictEqual({ value: kept })
  })

  it('gives back exactly what was given, and nothing for what was left out', () => {
    expect(judge({ socket: SOCKET })).toEqual({ value: { socket: SOCKET } })
    expect(judge({ socket: SOCKET, holder: 'worker-1' })).toEqual({
      value: { socket: SOCKET, holder: 'worker-1' },
    })
    const unitPort = { prefix: '/state/run/u-', suffix: '.sock' }
    expect(judge({ socket: SOCKET, holder: 'worker-1', local, unitPort })).toEqual({
      value: { socket: SOCKET, holder: 'worker-1', local, unitPort },
    })
  })
})
