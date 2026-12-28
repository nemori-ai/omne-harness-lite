// The floating panels of an application that is not the one in use: the system keeps them out of sight until it is, and the
// application itself takes them for shown. It tells of each as it opens it, and of none when it is asked what there is; all
// that is in one answers.
import AppKit
import ApplicationServices

private let connection: (@convention(c) () -> Int32)? = skyLight("SLSMainConnectionID")
private let tagsOf: (@convention(c) (Int32, CGWindowID, UnsafeMutablePointer<UInt64>, Int32) -> Int32)? = skyLight("SLSGetWindowTags")

final class PutAway: @unchecked Sendable {
  /// Of a window that its application wants shown, whether or not it is; one that was closed has it no more.
  private static let wanted: UInt64 = 0x2000
  private let lock = NSLock()
  private var listened: [pid_t: AXObserver] = [:]
  private var opened: [pid_t: [CGWindowID: AXUIElement]] = [:]
  private let loop: CFRunLoop

  init() {
    let (ready, box) = (DispatchSemaphore(value: 0), Loop())
    Thread {
      box.loop = CFRunLoopGetCurrent()
      // One with nothing to wait for would end at once.
      CFRunLoopAddTimer(box.loop, CFRunLoopTimerCreateWithHandler(nil, .greatestFiniteMagnitude, 0, 0, 0) { _ in }, .defaultMode)
      ready.signal()
      CFRunLoopRun()
    }.start()
    ready.wait()
    loop = box.loop!
  }
  private final class Loop: @unchecked Sendable { var loop: CFRunLoop? }

  /// From here on it is heard of every window that this application opens.
  func listens(to pid: pid_t) {
    guard lock.withLock({ listened[pid] == nil }) else { return }
    var made: AXObserver?
    let heard: AXObserverCallback = { _, window, _, me in
      guard let me, let number = numberOf(window) else { return }
      var pid: pid_t = 0
      AXUIElementGetPid(window, &pid)
      Unmanaged<PutAway>.fromOpaque(me).takeUnretainedValue().notes(window, number, pid)
    }
    guard AXObserverCreate(pid, heard, &made) == .success, let made else { return }
    AXObserverAddNotification(made, AXUIElementCreateApplication(pid), kAXWindowCreatedNotification as CFString, Unmanaged.passUnretained(self).toOpaque())
    CFRunLoopAddSource(loop, AXObserverGetRunLoopSource(made), .defaultMode)
    lock.withLock {
      listened[pid] = made
      for one in listened.keys where !isRunning(one) { (listened[one], opened[one]) = (nil, nil) }
    }
  }
  private func notes(_ window: AXUIElement, _ number: CGWindowID, _ pid: pid_t) { lock.withLock { opened[pid, default: [:]][number] = window } }

  /// `known`: those that the application tells of when it is asked.
  func panels(of pid: pid_t, except known: Set<CGWindowID>) -> [(CGWindowID, AXUIElement)] {
    let all = lock.withLock { opened[pid] ?? [:] }.filter { !known.contains($0.key) }
    guard !all.isEmpty else { return [] }
    let away = Self.away(pid)
    return all.filter { away.contains($0.key) }.map { ($0.key, $0.value) }
  }
  private static func away(_ pid: pid_t) -> Set<CGWindowID> {
    let all = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    return Set(all.compactMap { one in
      guard one[kCGWindowOwnerPID as String] as? pid_t == pid, one[kCGWindowIsOnscreen as String] as? Bool != true,
        one[kCGWindowLayer as String] as? Int == Int(CGWindowLevelForKey(.floatingWindow)), let id = one[kCGWindowNumber as String] as? CGWindowID,
        let connection = connection?()
      else { return nil }
      var tags: UInt64 = 0
      return tagsOf?(connection, id, &tags, 64) == 0 && tags & wanted != 0 ? id : nil
    })
  }
}
