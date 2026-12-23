// Keeps its eyes on the six things of which a machine has one: who is in front, who has the keyboard, the input source,
// the pointer, the pasteboard, and the order of the windows. It writes each down when it changes and never touches any.
import AppKit
import ApplicationServices
import Carbon.HIToolbox

final class Witness: @unchecked Sendable {
  private var on = true
  private var last: [String: String] = [:]
  private let lock = NSLock()
  private let everyMs: UInt32

  init(everyMs: UInt32) { self.everyMs = everyMs }

  func start() {
    let center = NSWorkspace.shared.notificationCenter
    center.addObserver(
      forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: nil
    ) { [self] in
      let app = $0.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
      changed("front", ["pid": Int(app?.processIdentifier ?? 0)])
    }
    DistributedNotificationCenter.default().addObserver(
      forName: .init(kTISNotifySelectedKeyboardInputSourceChanged as String), object: nil, queue: .main
    ) { [self] _ in changed("input-source", ["id": inputSource()]) }
    // The input source and the front application are read right only on the main thread, which runs its loop.
    Timer.scheduledTimer(withTimeInterval: 0.01, repeats: true) { [self] _ in
      changed("input-source", ["id": inputSource()])
      changed("front", ["pid": Int(frontPid())])
    }
    Thread.detachNewThread { [self] in
      while on {
        look()
        log.write("awake")
        usleep(everyMs * 1000)
      }
    }
    Thread.detachNewThread { [self] in
      let system = AXUIElementCreateSystemWide()
      AXUIElementSetMessagingTimeout(system, 0.2)
      while on {
        if let pid = keyboard(system) { changed("keyboard", ["pid": Int(pid)]) }
        usleep(everyMs * 2000)
      }
    }
  }
  func stop() {
    on = false
    usleep(50_000)
  }

  private func look() {
    changed("windows", ["windows": windows().map { [Int($0.id), Int($0.pid)] }])
    changed("pasteboard", ["count": NSPasteboard.general.changeCount])
    let at = CGEvent(source: nil)?.location ?? .zero
    changed("pointer", ["x": at.x, "y": at.y])
  }

  /// The application that gets the keys. It can be another than the one in front: a panel takes them without coming forward.
  private func keyboard(_ system: AXUIElement) -> pid_t? {
    var focused: CFTypeRef?
    let name = kAXFocusedApplicationAttribute as CFString
    guard AXUIElementCopyAttributeValue(system, name, &focused) == .success, let focused else {
      return nil
    }
    var pid: pid_t = 0
    return AXUIElementGetPid(focused as! AXUIElement, &pid) == .success ? pid : nil
  }

  private func changed(_ kind: String, _ fields: [String: Any]) {
    let moment = nowNs()
    let word = "\(fields)"
    lock.withLock {
      guard last[kind] != word else { return }
      last[kind] = word
      log.write(kind, fields, at: moment)
    }
  }
}

func inputSource() -> String {
  guard let one = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue(),
    let id = TISGetInputSourceProperty(one, kTISPropertyInputSourceID)
  else { return "?" }
  return Unmanaged<CFString>.fromOpaque(id).takeUnretainedValue() as String
}
