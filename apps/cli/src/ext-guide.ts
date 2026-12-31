/** What an author reads first. It names no point and no category: those are asked for, so this text stays true as they come and go. */
export const EXT_GUIDE = `omne ext: extend omne from outside.

Everything here is asked of the omne you are logged in to, at the moment you ask. Do not guess a name or a field.

Learn
  omne ext find <words>                     A few words, 200 characters at most. Points, interface parts, exemplars and categories by the words a person would use.
  omne ext tree [--side server|client] [--under <host>] [--depth <n>]
  omne ext show <name>                      A point, a part, a port (plugin.ports/<port>) or a protocol (<name>/v<major>): what it takes to every field, a member to copy, how to try one.
  omne ext categories                       The kinds of assets there are, and when to make which.
  omne ext help <category>[/<place>]        How one of a category is written.
  omne ext changes [--since <revision>]     What appeared or went away.
  omne ext read skill:extending-the-app SKILL.md
                                            How to go about it. omne ext list skill names the other guides; with no file, read lists the files.
Make
  omne ext export <category>:<name> --dir <directory>
                                            The files of an exemplar, or of one held here, to work from.
  omne ext impact <category>:<name> --dir <directory> | --data <JSON|@file>
                                            What publishing it would do. A line that starts with ! says what is wrong and where; the exit code is then 3.
  omne ext publish <category>:<name> --dir <directory> | --data <JSON|@file>
                                            Publishes it for this tenant; a new one is in effect at once.
  omne ext add <git address>#<commit> [--path <directory>] [--as <category>:<name>]
                                            Takes one from a repository, asks its impact, and publishes it when nothing is wrong. The commit is written in full.
  omne ext show <category>:<name>           Whether each part of it is in effect, and what went wrong lately.
  omne ext enable|disable|remove <category>:<name>
  omne ext list <category>                  What this tenant holds. --available lists what came with this deployment; omne ext install <name> takes one.
Try, with the login of the person: one a person gave you does not reach these, so say what to try and ask them
  omne call <protocol>/v<major> <operation> [--body <JSON>]
                                            A protocol your plugin serves.
  omne create-session, then omne send-input An agent inside, to use what you made.

Some steps are a person's: a secret, a consent, a card. Say which one and where; do not go around it.
An agent inside omne can do more than you can from here: open the interface and try it itself, call a new tool in the same conversation, and keep improving it while it works.
`
