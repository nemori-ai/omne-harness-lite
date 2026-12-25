import { sep } from 'node:path'
import type { PathStyle } from '@omne-harness/execution-environment-contract'

export const HOST_PATHS: PathStyle = sep === '/' ? 'posix' : 'windows'
