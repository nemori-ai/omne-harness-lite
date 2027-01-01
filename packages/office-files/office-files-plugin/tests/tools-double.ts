import { OfficialToolsService } from '@omne-harness/plugin-official/cordis'

/** Where a plugin puts its tools, without the release they are checked against: it keeps their names. */
export class ToolsDouble extends OfficialToolsService {
  readonly brought: string[] = []
  bring(name: string): void {
    this.brought.push(name)
  }
}
