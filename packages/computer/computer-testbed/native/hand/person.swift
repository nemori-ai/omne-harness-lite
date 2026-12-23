// Types as the person would: keys for the whole system, one after another, into whatever has the keyboard.
import AppKit

/// The ANSI key codes of the letters it types, none twice in a row, so a lost key is told from a late one.
private let letters: [(String, CGKeyCode)] = [
  ("a", 0), ("s", 1), ("d", 2), ("f", 3), ("h", 4), ("g", 5), ("z", 6), ("x", 7), ("c", 8), ("v", 9),
  ("b", 11), ("q", 12), ("w", 13), ("e", 14), ("r", 15), ("y", 16), ("t", 17), ("o", 31), ("u", 32),
  ("i", 34), ("p", 35), ("l", 37), ("j", 38), ("k", 40), ("n", 45), ("m", 46),
]

/// It stops when the window of the person is no longer in front for long: the keys would go into somebody else's work.
func typeAsPerson(_ count: Int, into person: pid_t, gapMs: UInt32) {
  let source = CGEventSource(stateID: .hidSystemState)
  var strayed = 0
  for at in 0..<count {
    strayed = frontPid() == person ? 0 : strayed + 1
    if strayed > 3 { return log.write("stopped", ["why": "the person's window lost its place", "typed": at]) }
    let (letter, code) = letters[at % letters.count]
    log.write("typed", ["chars": letter])
    for down in [true, false] {
      let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
      event?.flags = []
      event?.post(tap: .cghidEventTap)
      usleep(gapMs * 500)
    }
  }
}
