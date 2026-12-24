// Writes down each change of the six things of which a machine has one, and never touches any. Each of its threads says for
// itself that it is awake: one that was held up saw nothing, whatever the others saw.
import AppKit
import ApplicationServices
import Carbon.HIToolbox

final class Witness: @unchecked Sendable {
  private var on = true
  private var last: [String: String] = [:]
  private let lock = NSLock()
  private let looking = NSLock()
  private var named: Set<pid_t> = []
  private let everyMs: UInt32
  private let polls = argument("poll") != "no"
  private let listens = argument("told") != "no"
  private var news: OrderNews?

  init(everyMs: UInt32) { self.everyMs = everyMs }

  func start() {
    hurry()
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
    if listens {
      news = OrderNews { [self] window in
        log.write("order-told", ["window": Int(window)])
        look(by: "told")
      }
      news?.follow(windows().map(\.id))
    }
    // The input source and the front application are read right only on the main thread, which runs its loop.
    let timer = Timer(timeInterval: Double(everyMs) / 1000, repeats: true) { [self] _ in
      changed("input-source", ["id": inputSource()])
      changed("front", ["pid": Int(frontPid())])
      log.write("awake", ["of": "main"])
    }
    timer.tolerance = 0
    RunLoop.main.add(timer, forMode: .common)
    look(by: "start")
    if polls { again("windows") { [self] in look(by: "poll") } }
    let system = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(system, 0.2)
    again("keyboard") { [self] in
      let pid = keyboard(system)
      changed("keyboard-answers", ["yes": pid != nil])
      if let pid { changed("keyboard", ["pid": Int(pid)]) }
    }
  }
  func stop() {
    on = false
    usleep(50_000)
  }

  private func again(_ name: String, _ look: @escaping () -> Void) {
    Thread.detachNewThread { [self] in
      hurry()
      while on {
        look()
        log.write("awake", ["of": name])
        usleep(everyMs * 1000)
      }
    }
  }
  /// Asks the system to run this thread on time however busy the machine is.
  private func hurry() {
    var base = mach_timebase_info_data_t()
    mach_timebase_info(&base)
    let ms = Double(base.denom) / Double(base.numer) * 1e6
    var policy = thread_time_constraint_policy_data_t(
      period: UInt32(5 * ms), computation: UInt32(2 * ms), constraint: UInt32(5 * ms), preemptible: 1)
    let count = MemoryLayout.size(ofValue: policy) / MemoryLayout<integer_t>.size
    let answer = withUnsafeMutablePointer(to: &policy) {
      $0.withMemoryRebound(to: integer_t.self, capacity: count) {
        thread_policy_set(
          pthread_mach_thread_np(pthread_self()), thread_policy_flavor_t(THREAD_TIME_CONSTRAINT_POLICY), $0,
          mach_msg_type_number_t(count))
      }
    }
    if answer != KERN_SUCCESS { log.write("not-hurried", ["answer": Int(answer)]) }
  }

  private func look(by: String) {
    // One look at a time: what an earlier look saw is never written after what a later one saw.
    let now = looking.withLock {
      let now = windows().filter { !$0.isInTheBar }
      for pid in Set(now.map(\.pid)).subtracting(named) { name(pid) }
      changed("windows", ["windows": now.map { [Int($0.id), Int($0.pid)] }], by: by)
      return now
    }
    if by == "poll" { DispatchQueue.main.async { [self] in news?.follow(now.map(\.id)) } }
    changed("pasteboard", ["count": NSPasteboard.general.changeCount])
    let at = CGEvent(source: nil)?.location ?? .zero
    changed("pointer", ["x": at.x, "y": at.y])
  }

  private func name(_ pid: pid_t) {
    named.insert(pid)
    var path = [CChar](repeating: 0, count: 4096)
    proc_pidpath(pid, &path, UInt32(path.count))
    let bundle = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? ""
    log.write("application", ["of": "\(pid)", "pid": Int(pid), "bundle": bundle, "path": String(cString: path)])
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

  private func changed(_ kind: String, _ fields: [String: Any], by: String? = nil) {
    let moment = nowNs()
    let word = "\(fields)"
    lock.withLock {
      guard last[kind] != word else { return }
      last[kind] = word
      log.write(kind, by.map { fields.merging(["by": $0]) { mine, _ in mine } } ?? fields, at: moment)
    }
  }
}

func inputSource() -> String { TISCopyCurrentKeyboardInputSource().map { idOf($0.takeRetainedValue()) } ?? "?" }
func idOf(_ source: TISInputSource) -> String {
  guard let id = TISGetInputSourceProperty(source, kTISPropertyInputSourceID) else { return "?" }
  return Unmanaged<CFString>.fromOpaque(id).takeUnretainedValue() as String
}
