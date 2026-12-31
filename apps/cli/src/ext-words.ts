const ONE = '([a-zA-Z][\\w-]*|<name>)'

/** What the two tools of the agents say, put as this command line says it. The first rule that fits a phrase takes it. */
const PHRASES: readonly (readonly [RegExp, string])[] = [
  [/^done Omne(?:ExtensionPoints|Extensions) .*\n?/u, ''],
  [
    /^Usage: OmneExtensions \{"command": "publish".*$/mu,
    'Usage: omne ext publish <category>:<name> --dir <directory> | --data <JSON|@file>',
  ],
  [
    /configure with category (\S+), the name, item (\S+) and value "([^"]+)"/gu,
    `omne setting set $1:<name> $2 --value '"$3"'`,
  ],
  [
    /export, with OmneExtensions among your tools/gu,
    'omne ext export plugin:<name> --dir <directory>',
  ],
  [/help category=(\S+), with OmneExtensions among your tools/gu, 'omne ext help $1'],
  [
    /with OmneExtensions among your tools: export category=plugin name=<name> dir=<dir>/gu,
    'omne ext export plugin:<name> --dir <directory>',
  ],
  [
    /to copy into your workspace, with OmneExtensions among your tools: export with category "plugin", name "([^"]+)", dir "[^"]+"/gu,
    'to copy it: omne ext export plugin:$1 --dir $1',
  ],
  [
    new RegExp(
      `(?:with OmneExtensions among your tools: |OmneExtensions )help with name publish and category ${ONE}`,
      'gu',
    ),
    'omne ext help $1',
  ],
  [
    /Export one with OmneExtensions export \(category plugin, name <key>, dir <dir>\)/gu,
    'Export one with omne ext export plugin:<key> --dir <directory>',
  ],
  [/(?<=: |in )help with category (\S+?)(?=[.\s]|$)/gu, 'omne ext help $1'],
  [
    /^publish \{.*$/mu,
    'omne ext publish <category>:<name> --dir <directory> | --data <JSON|@file>',
  ],
  [/OmneExtensions show with its category and its name/gu, 'omne ext show <category>:<name>'],
  [
    /OmneExtensions settings with category "independent" and name "[^"]+" to list these items, and configure to write one/gu,
    'omne setting list --independent to list these items, and omne setting set --independent to write one',
  ],
  [/OmneExtensions settings\b/gu, 'omne setting list'],
  [/OmneExtensions configure\b/gu, 'omne setting set'],
  [/OmneExtensions clear-data\b/gu, 'omne ext clear-data'],
  [/OmneExtensions list with available true/gu, 'omne ext list --available'],
  [
    /install takes one by its name|Install one with OmneExtensions install and its name/gu,
    'Install one with omne ext install <name>',
  ],
  [/Omne(?:ExtensionPoints|Extensions)\b/gu, 'omne ext'],
  [/`omne ext` and `omne ext`/gu, '`omne ext`'],
]

/** The words of an answer for a reader at this command line: the same facts, with the commands it has. */
export const outsideWords = (text: string): string =>
  PHRASES.reduce((said, [phrase, put]) => said.replace(phrase, put), text)

const INSIDE_ONLY =
  /Omne(?:ExtensionPoints|Extensions)|among your tools|category=|with category "|configure with category|"command": "/u

/** Whether a text still tells its reader to use a tool that only the agents have. */
export const speaksInside = (text: string): boolean => INSIDE_ONLY.test(text)
