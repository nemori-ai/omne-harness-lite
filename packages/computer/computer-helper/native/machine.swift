import AppKit
import ApplicationServices
import ScreenCaptureKit

/// Held by one helper of a login user at a time, whichever server started it; it goes when the process goes.
final class DesktopLock {
  private var descriptor: Int32 = -1

  func take() -> Bool {
    if descriptor >= 0 { return true }
    let home = FileManager.default.homeDirectoryForCurrentUser
    let place = home.appendingPathComponent("Library/Application Support/omne-computer", isDirectory: true)
    try? FileManager.default.createDirectory(at: place, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let opened = open(place.appendingPathComponent("desktop.lock").path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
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
enum StartRefused: String, Error { case personHere = "person-here", failed }

/// Starts an application behind what the person has, once their hands rest, and sends it back if it comes forward.
@MainActor func start(_ app: AppFacts, waitMs: Double, restSeconds: Double = 2) async throws -> Started {
  let patience = ProcessInfo.processInfo.systemUptime + waitMs / 1000
  while handsRestedFor() < restSeconds {
    guard ProcessInfo.processInfo.systemUptime < patience else { throw StartRefused.personHere }
    try? await Task.sleep(for: .milliseconds(100))
  }
  let before = NSWorkspace.shared.frontmostApplication
  let quietly = NSWorkspace.OpenConfiguration()
  quietly.activates = false
  quietly.addsToRecentItems = false
  guard let opened = try? await NSWorkspace.shared.openApplication(at: app.path, configuration: quietly),
    let run = Run(opened)
  else { throw StartRefused.failed }
  var came = false
  // An application that comes forward by itself does so just after it shows a window, some of them more than once.
  let now = { ProcessInfo.processInfo.systemUptime }
  let until = now() + 8
  var settled: Double?
  while now() < min(settled ?? until, until) {
    if NSWorkspace.shared.frontmostApplication?.processIdentifier == run.pid, let back = before?.bundleURL {
      came = true
      _ = try? await NSWorkspace.shared.openApplication(at: back, configuration: NSWorkspace.OpenConfiguration())
      settled = now() + 1.5
    }
    let shown = attribute(AXUIElementCreateApplication(run.pid), kAXWindowsAttribute) as? [AXUIElement] ?? []
    if settled == nil, opened.isFinishedLaunching, !shown.isEmpty { settled = now() + 1.5 }
    try? await Task.sleep(for: .milliseconds(10))
  }
  return Started(run: run, cameForward: came)
}
