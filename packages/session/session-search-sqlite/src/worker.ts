import { workerData } from 'node:worker_threads'
import { answerFrom } from './answering.ts'
import { createStore, type StoreOptions } from './store.ts'

// One thread of the index: it owns its database handles and answers one call at a time.
answerFrom(createStore(workerData as StoreOptions))
