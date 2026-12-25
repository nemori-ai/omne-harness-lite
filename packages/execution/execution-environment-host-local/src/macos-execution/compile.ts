import {
  compileNativeProgram,
  nativeProgram,
  type CompileTools,
  type NativeProgram,
} from '../macos-native/program.ts'
import { sessionReaderSource } from './native-source.ts'

export type SessionReader = NativeProgram

const NAME = 'omne-session'

export const sessionReader = nativeProgram(NAME, sessionReaderSource, 'omne-macos-execution')

export const compileSessionReader = (tools: CompileTools): Promise<SessionReader> =>
  compileNativeProgram(tools, NAME, sessionReaderSource)
