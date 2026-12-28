import { parentPort, workerData } from 'node:worker_threads'
import { DomainWriter } from './domain-writer.ts'
import { ModuleCache } from './modules.ts'
import type { ToWriterThread, WriterMessage, WriterThreadData } from './protocol.ts'

const port = parentPort
if (port === null) throw new Error('writer.ts must run in a Worker')
const { catalog } = workerData as WriterThreadData
const modules = new ModuleCache()
const writers = new Map<number, DomainWriter>()
const tell = (message: WriterMessage): void => port.postMessage(message)

port.on('message', (message: ToWriterThread) => {
  if ('attach' in message) {
    const { generation } = message.attach
    const ended = (): void => {
      writers.delete(generation)
      tell({ event: 'ended', generation })
    }
    writers.set(
      generation,
      new DomainWriter({ ...message.attach, catalog }, modules, tell, ended),
    )
    return
  }
  writers.get(message.generation)?.receive(message.id, message.request)
})
