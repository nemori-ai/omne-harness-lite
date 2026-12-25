import { nativeProgram } from '../macos-native/program.ts'
import { filesHelperSource } from './helper-source.ts'

export const filesHelper = nativeProgram('omne-files', filesHelperSource, 'omne-macos-files')
