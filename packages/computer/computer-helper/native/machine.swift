import AppKit
import ApplicationServices
import ScreenCaptureKit

/// Built for trials: it does what a test asks for, and never what a person was not asked about.
let trial = Bundle.main.bundleIdentifier == "ai.nemori.trial.helper"

/// Held by one helper of a login user at a time, whichever server started it; it goes when the process goes. The one built
/// for trials has its own, and so stands in nobody's way.
final class DesktopLock {
  private var descriptor: Int32 = -1
  var isHeld: Bool { descriptor >= 0 }

  func take() -> Bool {
    if descriptor >= 0 { return true }
    let home = FileManager.default.homeDirectoryForCurrentUser
    let place = home.appendingPathComponent("Library/Application Support/omne-computer", isDirectory: true)
    try? FileManager.default.createDirectory(at: place, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let name = trial ? "trial.lock" : "desktop.lock"
    let opened = open(place.appendingPathComponent(name).path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
    guard opened >= 0 else { return false }
    guard flock(opened, LOCK_EX | LOCK_NB) == 0 else {
      close(opened)
      return false
    }
    descriptor = opened
    return true
  }
}

/// Why nobody can use the desktop, by what the system says of this login session; nil when somebody can.
func absence(in session: [String: Any]?) -> String? {
  if session?[kCGSessionOnConsoleKey as String] as? Bool != true { return "another-user" }
  return session?["CGSSessionScreenIsLocked"] as? Bool == true ? "locked" : nil
}

func readiness(_ lock: DesktopLock) -> [String: Any] {
  let absent = absence(in: CGSessionCopyCurrentDictionary() as? [String: Any])
  if let because = absent ?? (lock.take() ? nil : "another-server") { return ["kind": "away", "because": because] }
  return ["kind": "ready", "missing": missing()]
}
/// One that goes has the desktop until all it did is over, which is within three seconds: only who is there longer than
/// this one waits is of another server.
@MainActor func readinessOnceFree(_ lock: DesktopLock, since began: Double) async -> [String: Any] {
  while true {
    let told = readiness(lock)
    let taken = told["because"] as? String == "another-server"
    if !taken || ProcessInfo.processInfo.systemUptime - began > 3.5 { return told }
    try? await Task.sleep(for: .milliseconds(50))
  }
}

func missing() -> [String] {
  (AXIsProcessTrusted() ? [] : ["accessibility"]) + (CGPreflightScreenCaptureAccess() ? [] : ["screen-recording"])
}

/// Brings up what the system asks for each permission and waits for the person. The first picture brings a second question
/// of the system for the screen, so it is taken here, with the person present, and not in the middle of some work.
func guide(_ wanted: [String], waitSeconds: Double) async -> [String] {
  if wanted.contains("accessibility") {
    _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue(): true] as CFDictionary)
  }
  if wanted.contains("screen-recording") { CGRequestScreenCaptureAccess() }
  let until = ProcessInfo.processInfo.systemUptime + waitSeconds
  while !Set(missing()).isDisjoint(with: wanted), ProcessInfo.processInfo.systemUptime < until {
    try? await Task.sleep(for: .milliseconds(500))
  }
  if wanted.contains("screen-recording"), CGPreflightScreenCaptureAccess() {
    _ = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
  }
  return missing()
}

/// Seconds since the person last touched the keyboard or the pointer. Keys a program sends do not count.
func handsRestedFor() -> Double {
  let kinds: [CGEventType] = [.keyDown, .leftMouseDown, .rightMouseDown, .mouseMoved, .scrollWheel, .leftMouseDragged]
  return kinds.map { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) }.min() ?? 0
}

struct Started {
  let run: Run
  let cameForward: Bool
}
enum StartRefused: String, Error {
  case personHere = "person-here", failed, locked, halted, changed
}

private final class Flag: @unchecked Sendable {
  private let lock = NSLock()
  private var raised = false
  var up: Bool { lock.withLock { raised } }
  func raise() { lock.withLock { raised = true } }
}

/// What the system answers of an application it was asked to open.
@MainActor private final class Handed {
  var isOver = false
  var app: NSRunningApplication?
}

@MainActor private func runningNow(_ path: URL) -> NSRunningApplication? {
  NSWorkspace.shared.runningApplications.first { $0.bundleURL?.resolvingSymlinksInPath() == path }
}
/// Starts an application where nobody looks, and sends it back if it comes forward. With a file, one that runs already is
/// handed it the same way. Where it has to be done before the person, it waits until their hands rest. Stopped by the name
/// of its batch until the system is asked.
@MainActor func start(
  _ app: AppFacts, _ file: FileToOpen?, _ batch: String, _ lanes: Lanes, _ stops: Stops, _ seat: SeatWatch, _ stage: Stage, waitMs: Double,
  restSeconds: Double = 2
) async throws -> Started {
  func goes(_ verdict: Stops.Verdict) throws {
    if verdict != .goes { throw verdict == .locked ? StartRefused.locked : .halted }
  }
  try goes(stops.begins(batch))
  defer { stops.ends(batch) }
  let patience = ProcessInfo.processInfo.systemUptime + waitMs / 1000
  // Before anything of it can show: a display takes a while to come.
  let isApart = await Task.detached { stage.screen.opens() }.value != nil
  // Whoever had it may have let go of it since it was brought there. Only one that the person can see stays with them.
  var isTheirs = false
  if let run = runningNow(app.path).flatMap({ Run($0) }) {
    isTheirs = await Task.detached { stage.takes(run, forWindow: false) }.value == .inPlace
  }
  while !isApart || isTheirs, handsRestedFor() < restSeconds {
    guard ProcessInfo.processInfo.systemUptime < patience else { throw StartRefused.personHere }
    try? await Task.sleep(for: .milliseconds(100))
    try goes(stops.verdict(batch))
  }
  try goes(stops.verdict(batch))
  let running = runningNow(app.path)
  // Where the person is, nothing is opened over what they have.
  if let running, running.processIdentifier == frontPid() { throw StartRefused.personHere }
  let quietly = NSWorkspace.OpenConfiguration()
  quietly.activates = false
  // Its windows are for the screen of the agents, and nobody sees them on the way there.
  quietly.hides = running == nil
  quietly.addsToRecentItems = false
  // Better nothing than a question of the system over what the person does.
  if file != nil { quietly.promptsUserIfNeeded = false }
  if let file, identity(of: file.url) != file.id { throw StartRefused.changed }
  seat.opens(app.path, running?.processIdentifier)
  defer { seat.opened(app.path) }
  // Watched while the system is still at it: an application may come forward before that is over, or though it failed.
  let handed = Handed()
  Task {
    handed.app = if let file {
      try? await NSWorkspace.shared.open([file.url], withApplicationAt: app.path, configuration: quietly)
    } else {
      try? await NSWorkspace.shared.openApplication(at: app.path, configuration: quietly)
    }
    handed.isOver = true
  }
  while !handed.isOver {
    // Known to the system before it says that it is open, and its first window may come in between.
    if running == nil, let new = runningNow(app.path).flatMap({ Run($0) }) { stage.expects(new) }
    try? await Task.sleep(for: .milliseconds(2))
  }
  // It was handed over: nothing more comes of it that a stop could keep back.
  stops.ends(batch)
  let now = { ProcessInfo.processInfo.systemUptime }
  guard let opened = handed.app, let run = Run(opened) else {
    try? await Task.sleep(for: .milliseconds(500))
    throw StartRefused.failed
  }
  if running == nil { stage.expects(run) }
  seat.opens(app.path, run.pid)
  // An application that comes forward by itself does so just after it shows a window, some of them more than once.
  let (since, until) = (now(), now() + 8)
  var settled: Double?
  // Asked beside the watch: an application that is slow to answer while it starts must not hold up anything else.
  let showing = Flag()
  let asking = Task.detached {
    while !Task.isCancelled, !showing.up {
      let all = try? await lanes.ask(run) { try attribute(AXUIElementCreateApplication(run.pid), kAXWindowsAttribute) }
      if let all = all as? [AXUIElement], !all.isEmpty { showing.raise() }
      try? await Task.sleep(for: .milliseconds(20))
    }
  }
  defer { asking.cancel() }
  while now() < min(settled ?? until, until), seat.seen(app.path)?.isPersons == false {
    if let came = seat.seen(app.path)?.cameAt { settled = max(came, since) + 1.5 }
    if settled == nil, opened.isFinishedLaunching, showing.up { settled = now() + 1.5 }
    try? await Task.sleep(for: .milliseconds(10))
  }
  // A window that only passed over what the person has came forward too.
  return Started(run: run, cameForward: seat.seen(app.path)?.cameAt != nil)
}
