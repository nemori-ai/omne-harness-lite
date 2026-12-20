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
const unitPort = { prefix: '/state/run/u-', suffix: '.sock' }
const valid = { socket: SOCKET, holder: 'worker-1', local, unitPort }

describe('the configuration of a storage that asks the storage service', () => {
  it('needs the socket of the storage service, as a name that is not empty', () => {
    const socket = ['socket must name the storage service socket']
    expect(refused(undefined)).toEqual(socket)
    expect(refused({})).toEqual(socket)
    expect(refused({ ...valid, socket: '' })).toEqual(socket)
    expect(refused({ ...valid, socket: 7 })).toEqual(socket)
  })

  it('needs a holder name that is not empty', () => {
    const holder = ['holder must name what this process holds domains as']
    expect(refused({ socket: SOCKET, local, unitPort })).toEqual(holder)
    expect(refused({ ...valid, holder: '' })).toEqual(holder)
    expect(refused({ ...valid, holder: 7 })).toEqual(holder)
  })

  it('needs a unitPort with string prefix and suffix', () => {
    const port = ['unitPort must name the prefix and suffix of the unit sockets']
    expect(refused({ socket: SOCKET, holder: 'worker-1', local })).toEqual(port)
    expect(refused({ ...valid, unitPort: { prefix: '/a' } })).toEqual(port)
  })

  it('judges the storage it keeps itself by the rules of the provider', () => {
    expect(refused({ ...valid, local: { ...local, lockWaitMs: 0 } })).toEqual([
      'local.lockWaitMs: must be a finite positive integer',
    ])
  })

  it('takes the limit its Workers start at only as a whole number above none', () => {
    const limit = ['workerLimit must be a whole number of Workers']
    expect(refused({ ...valid, workerLimit: 0 })).toEqual(limit)
    expect(refused({ ...valid, workerLimit: 2.5 })).toEqual(limit)
    expect(refused({ ...valid, workerLimit: '5' })).toEqual(limit)
    expect(judge({ ...valid, workerLimit: 5 })).toEqual({ value: { ...valid, workerLimit: 5 } })
    expect(judge(valid)).toStrictEqual({ value: valid })
  })

  it('gives back exactly what was given, and nothing for what was left out', () => {
    expect(judge(valid)).toEqual({ value: valid })
  })
})
