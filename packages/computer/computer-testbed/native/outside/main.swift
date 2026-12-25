// Stands outside and says what a person at this machine could see of the applications that were started since it began: for
// how long, and where; whether any took the front, and whether their own windows or displays were moved. It ends as soon as
// the person is back (3), or when it is told to (0).
import AppKit

private func uptime() -> Double { ProcessInfo.processInfo.systemUptime }
private func idle() -> Double {
  let kinds: [CGEventType] = [.keyDown, .leftMouseDown, .rightMouseDown, .mouseMoved, .scrollWheel, .leftMouseDragged, .flagsChanged]
  return kinds.map { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) }.min()!
}
/// Of its program: the name that a person reads depends on the language of the machine.
private func programName(_ app: NSRunningApplication) -> String { app.executableURL?.lastPathComponent ?? "?" }
private struct Seen {
  let id: UInt32, pid: pid_t, layer: Int, isOpaque: Bool, frame: CGRect
}
private func windows() -> [Seen] {
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
  return all.compactMap { one in
    guard let id = one[kCGWindowNumber as String] as? UInt32, let pid = one[kCGWindowOwnerPID as String] as? pid_t,
      let box = one[kCGWindowBounds as String] as? NSDictionary, let frame = CGRect(dictionaryRepresentation: box)
    else { return nil }
    let alpha = one[kCGWindowAlpha as String] as? Double ?? 1
    return alpha > 0 ? Seen(id: id, pid: pid, layer: one[kCGWindowLayer as String] as? Int ?? 0, isOpaque: alpha > 0.99, frame: frame) : nil
  }
}
/// What is left of a box beside another that lies over it.
private func beside(_ over: CGRect, _ box: CGRect) -> [CGRect] {
  let cut = box.intersection(over)
  if cut.isNull || cut.isEmpty { return [box] }
  return [
    CGRect(x: box.minX, y: box.minY, width: box.width, height: cut.minY - box.minY),
    CGRect(x: box.minX, y: cut.maxY, width: box.width, height: box.maxY - cut.maxY),
    CGRect(x: box.minX, y: cut.minY, width: cut.minX - box.minX, height: cut.height),
    CGRect(x: cut.maxX, y: cut.minY, width: box.maxX - cut.maxX, height: cut.height),
  ].filter { $0.width > 1 && $0.height > 1 }
}
/// Milliseconds; `bare` where nothing else lay over it.
private struct Shown: Encodable {
  var name = ""
  var ms = 0.0, bare = 0.0, longest = 0.0
  var places: Set<String> = []
}
private struct Said: Encodable {
  let isBack: Bool, seconds: Double, shown: [Shown], msInFront: [String: Double], theirWindows: Int, windowsMoved: Int, displaysMoved: Bool
}

private let (began, idleAtFirst) = (uptime(), idle())
private let displays: [CGDirectDisplayID: CGRect] = {
  var (ids, count) = ([CGDirectDisplayID](repeating: 0, count: 32), UInt32(0))
  CGGetOnlineDisplayList(32, &ids, &count)
  return Dictionary(uniqueKeysWithValues: ids.prefix(Int(count)).map { ($0, CGDisplayBounds($0)) })
}()
private let old = Set(NSWorkspace.shared.runningApplications.map(\.processIdentifier))
private let home = NSWorkspace.shared.frontmostApplication?.processIdentifier
private func theirs() -> [UInt32: CGRect] {
  Dictionary(uniqueKeysWithValues: windows().filter { $0.layer == 0 && old.contains($0.pid) }.map { ($0.id, $0.frame) })
}
private let was = theirs()
private var (shown, runs, front, displaysMoved, last) = ([pid_t: Shown](), [pid_t: Double](), [String: Double](), false, began)

private func ends(isBack: Bool) -> Never {
  usleep(500_000)
  let now = theirs()
  let said = Said(
    isBack: isBack, seconds: uptime() - began, shown: shown.values.sorted { $0.ms > $1.ms }, msInFront: front,
    theirWindows: was.count, windowsMoved: was.filter { now[$0.key] != nil && now[$0.key] != $0.value }.count, displaysMoved: displaysMoved)
  print(String(decoding: try! JSONEncoder().encode(said), as: UTF8.self))
  exit(isBack ? 3 : 0)
}
private func looks() {
  let now = uptime()
  let passed = (now - last) * 1_000
  last = now
  if idle() + 1 < idleAtFirst + now - began { ends(isBack: true) }
  if displays.contains(where: { CGDisplayBounds($0.key) != $0.value }) { displaysMoved = true }
  var (over, up) = ([CGRect](), Set<pid_t>())
  for one in windows() {
    defer { if one.isOpaque, one.layer == 0 { over.append(one.frame) } }
    let parts = displays.values.map { $0.intersection(one.frame) }.filter { !$0.isNull && $0.width > 1 && $0.height > 1 }
    guard !old.contains(one.pid), !parts.isEmpty, let app = NSRunningApplication(processIdentifier: one.pid) else { continue }
    var known = shown[one.pid] ?? Shown(name: programName(app))
    if !over.reduce(parts, { rest, box in rest.flatMap { beside(box, $0) } }).isEmpty { known.bare += passed }
    known.places.insert("\(one.layer): \(one.frame)")
    if up.insert(one.pid).inserted {
      known.ms += passed
      runs[one.pid, default: 0] += passed
      known.longest = max(known.longest, runs[one.pid]!)
    }
    shown[one.pid] = known
  }
  runs = runs.filter { up.contains($0.key) }
  if let one = NSWorkspace.shared.frontmostApplication, one.processIdentifier != home { front[programName(one), default: 0] += passed }
}

signal(SIGTERM, SIG_IGN)
private var isOver = false
private let told = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
told.setEventHandler { isOver = true }
told.resume()
while true {
  RunLoop.main.run(until: Date() + 0.002)
  if isOver { ends(isBack: false) }
  autoreleasepool(invoking: looks)
}
