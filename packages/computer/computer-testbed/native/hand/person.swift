// Types as the person would: keys for the whole system, one after another, into whatever has the keyboard.
import AppKit

/// The ANSI key codes of the letters it types, none twice in a row, so a lost key is told from a late one.
let letters: [(String, CGKeyCode)] = [
  ("a", 0), ("s", 1), ("d", 2), ("f", 3), ("h", 4), ("g", 5), ("z", 6), ("x", 7), ("c", 8), ("v", 9),
  ("b", 11), ("q", 12), ("w", 13), ("e", 14), ("r", 15), ("y", 16), ("t", 17), ("o", 31), ("u", 32),
  ("i", 34), ("p", 35), ("l", 37), ("j", 38), ("k", 40), ("n", 45), ("m", 46),
]
private let hardware = CGEventSource(stateID: .hidSystemState)

private func strike(_ code: CGKeyCode, halfMs: UInt32) {
  for down in [true, false] {
    guard let event = CGEvent(keyboardEventSource: hardware, virtualKey: code, keyDown: down) else { continue }
    event.flags = []
    Hands.signed(event).post(tap: .cghidEventTap)
    usleep(halfMs * 1000)
  }
}

/// It stops when the window of the person is no longer in front for long: the keys would go into somebody else's work.
func typeAsPerson(_ count: Int, into person: pid_t, gapMs: UInt32) {
  var strayed = 0
  for at in 0..<count where Hands.shared.stopped == nil {
    strayed = frontPid() == person ? 0 : strayed + 1
    if strayed > 3 { return log.write("stopped", ["why": "the person's window lost its place", "typed": at]) }
    let (letter, code) = letters[at % letters.count]
    log.write("typed", ["chars": letter])
    strike(code, halfMs: gapMs / 2)
  }
}

/// Goes on until it is told to end, and waits while the window of the person is not in front. With `han` it composes one
/// word over and over, and ends only between two words, as half a word would stay behind in the input method.
func typeUntilTold(into person: pid_t, gapMs: UInt32, han: Bool) {
  let word: [(String, CGKeyCode)] = [("n", 45), ("i", 34), ("h", 4), ("a", 0), ("o", 31), (" ", 49)]
  var (at, waits) = (0, false)
  while Hands.shared.stopped == nil {
    guard frontPid() == person else {
      if !waits { log.write("person-waits") }
      waits = true
      usleep(5_000)
      continue
    }
    waits = false
    for (letter, code) in han ? word : [letters[at % letters.count]] {
      guard !Hands.shared.touched, frontPid() == person else { break }
      log.write("typed", ["chars": letter])
      strike(code, halfMs: gapMs / 2)
    }
    at += 1
    if han {
      log.write("composed", ["words": at])
      usleep(150_000)
    }
  }
}
