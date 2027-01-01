// Stands outside and says what a person at this machine could see of the applications that were started since it began: for
// how long, and where; whether any took the front, and whether their own windows or displays were moved. It ends as soon as
// the person is back (3), or when it is told to (0).
import AppKit

private func uptime() -> Double { ProcessInfo.processInfo.systemUptime }
/// Where a program writes and clicks as a person would, only what it never does tells of one.
private let kinds: [CGEventType] =
  CommandLine.arguments.contains("typist")
  ? [.rightMouseDown, .mouseMoved, .scrollWheel, .leftMouseDragged]
  : [.keyDown, .leftMouseDown, .rightMouseDown, .mouseMoved, .scrollWheel, .leftMouseDragged, .flagsChanged]
private func idle() -> Double {
  return kinds.map { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) }.min()!
}
/// Of its program: the name that a person reads depends on the language of the machine.
private func programName(_ app: NSRunningApplication) -> String { app.executableURL?.lastPathComponent ?? "?" }
private let skyLight = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_NOW)
private func symbol<T>(_ name: String, _: T.Type) -> T { unsafeBitCast(dlsym(skyLight, name)!, to: T.self) }
private let connection = symbol("SLSMainConnectionID", (@convention(c) () -> Int32).self)()
private let spacesOf = symbol("SLSCopySpacesForWindows", (@convention(c) (Int32, Int32, CFArray) -> Unmanaged<CFArray>?).self)
private let spacesNow = symbol("SLSCopyManagedDisplaySpaces", (@convention(c) (Int32) -> Unmanaged<CFArray>?).self)
/// The desktops the displays show now, by the names of those displays.
private func desktops() -> [String: Int] {
  let all = spacesNow(connection)?.takeRetainedValue() as? [[String: Any]] ?? []
  return Dictionary(all.compactMap { one in
    guard let name = one["Display Identifier"] as? String, let now = (one["Current Space"] as? [String: Any])?["ManagedSpaceID"] as? Int else { return nil }
    return (name, now)
  }, uniquingKeysWith: { first, _ in first })
}
/// While something is dragged from one place to another the system lays a clear window over every display, and draws in it only
/// where the pointer of that application is.
private let dragging = Int(CGWindowLevelForKey(.draggingWindow))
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
  let isBack: Bool, began: Double, seconds: Double, shown: [Shown], home: String, went: [String], msInFront: [String: Double], theirWindows: Int, windowsMoved: Int, moves: [String], displaysMoved: [String]
  /// The longest that one of their windows was not where it had been.
  let awayMs: Double
  /// Which window came over which, while neither of them was the one in front.
  let raised: [String]
  /// How often the clipboard of the person was written to.
  let copies: Int
}

private let (began, idleAtFirst) = (uptime(), idle())
/// Those of the person, as they are now: what the agents have put up says by its numbers that it is theirs, and what the
/// system puts up where there is none is looked at by nobody.
private func theirDisplays() -> [CGDirectDisplayID: CGRect] {
  var (ids, count) = ([CGDirectDisplayID](repeating: 0, count: 32), UInt32(0))
  CGGetOnlineDisplayList(32, &ids, &count)
  let theirs = ids.prefix(Int(count)).filter { CGDisplayModelNumber($0) != 0x5679 && CGDisplayVendorNumber($0) != 0x756e_6b6e }
  let now = uptime()
  came = Dictionary(uniqueKeysWithValues: theirs.map { ($0, came[$0] ?? now) })
  // One that was only just put in shows nothing for a second or two.
  return Dictionary(uniqueKeysWithValues: theirs.filter { came[$0]! <= began || now - came[$0]! > 1 }.map { ($0, CGDisplayBounds($0)) })
}
private var came: [CGDirectDisplayID: Double] = [:]
private let atFirst = { () -> [CGDirectDisplayID: CGRect] in
  let first = theirDisplays()
  for one in came.keys { came[one] = began }
  return first.isEmpty ? theirDisplays() : first
}()
private func named(_ id: CGDirectDisplayID) -> String? {
  CGDisplayCreateUUIDFromDisplayID(id).map { CFUUIDCreateString(nil, $0.takeRetainedValue()) as String }
}
private func isThere(_ id: UInt32) -> Bool {
  let all = CGWindowListCopyWindowInfo([.optionIncludingWindow], id) as? [[String: Any]] ?? []
  return all.contains { $0[kCGWindowIsOnscreen as String] as? Bool == true }
}
/// The parts of a window that a person sees on their displays. A display shows the windows of its own desktop alone, also where
/// one of the display beside it reaches over the edge: `real-own-edge.spec.ts` looks at the picture itself.
private func parts(of one: Seen, _ now: [String: Int], on displays: [CGDirectDisplayID: CGRect]) -> [CGRect] {
  let over = displays.filter { _, box in
    let part = box.intersection(one.frame)
    return !part.isNull && part.width > 1 && part.height > 1
  }
  guard !over.isEmpty else { return [] }
  let its = spacesOf(connection, 7, [one.id] as CFArray)?.takeRetainedValue() as? [Int] ?? []
  // One that closed since it was listed is of no desktop any more.
  if its.isEmpty, !isThere(one.id) { return [] }
  return over.filter { id, _ in
    guard !its.isEmpty, let shown = named(id).flatMap({ now[$0] }) else { return true }
    return its.contains(shown)
  }.map { $0.value.intersection(one.frame) }
}
private let old = Set(NSWorkspace.shared.runningApplications.map(\.processIdentifier))
private let frontNow = symbol("_SLPSGetFrontProcess", (@convention(c) (UnsafeMutableRawPointer) -> Int32).self)
private let pidOf = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "GetProcessPID").map { unsafeBitCast($0, to: (@convention(c) (UnsafeRawPointer, UnsafeMutablePointer<pid_t>) -> Int32).self) }!
private func frontPid() -> pid_t? {
  var (process, pid): (UInt64, pid_t) = (0, 0)
  return frontNow(&process) == 0 && pidOf(&process, &pid) == 0 && pid > 0 ? pid : nil
}
/// Where the person is. Something that just ended leaves the front to another one, and a moment is given for that.
private let home: pid_t? = {
  var (at, since) = (frontPid(), uptime())
  while uptime() - since < 1, uptime() - began < 10 {
    usleep(20_000)
    let now = frontPid()
    if now != at { (at, since) = (now, uptime()) }
  }
  return at
}()
private func theirs() -> [UInt32: CGRect] {
  Dictionary(uniqueKeysWithValues: windows().filter { $0.layer == 0 && old.contains($0.pid) }.map { ($0.id, $0.frame) })
}
private let was = theirs()
private let copiedAtFirst = NSPasteboard.general.changeCount
/// Which of their windows went where, and when.
private var (moves, at) = ([String](), was)
private var away: [UInt32: Double] = [:]
private var (raised, over) = ([String](), [UInt32: Set<UInt32>]())
/// Those that lie over each window, of other programs than its own.
private func lies(_ all: [Seen]) -> [UInt32: Set<UInt32>] {
  let flat = all.filter { $0.layer == 0 }
  return Dictionary(uniqueKeysWithValues: flat.enumerated().map { nth, one in
    (one.id, Set(flat[..<nth].filter { $0.pid != one.pid && $0.frame.intersects(one.frame) }.map(\.id)))
  })
}
private func rises(_ all: [Seen], _ now: Double) {
  let (before, there) = (over, lies(all))
  over = there
  let front = frontPid()
  for (id, above) in there {
    guard let known = before[id] else { continue }
    for new in above.subtracting(known) {
      guard let one = all.first(where: { $0.id == new }), one.pid != front, raised.count < 200 else { continue }
      let name = { (pid: pid_t) in NSRunningApplication(processIdentifier: pid).map(programName) ?? "?" }
      raised.append("\(name(one.pid)) \(new) over \(name(all.first { $0.id == id }!.pid)) \(id), \(Int((now - began) * 1_000)) ms in")
    }
  }
}
private var (shown, runs, front, displaysMoved, last) = ([pid_t: Shown](), [pid_t: Double](), [String: Double](), [String](), uptime())

private func ends(isBack: Bool) -> Never {
  usleep(500_000)
  let now = theirs()
  let said = Said(
    isBack: isBack, began: began, seconds: uptime() - began, shown: shown.values.sorted { $0.ms > $1.ms }, home: home.flatMap(NSRunningApplication.init).map(programName) ?? "?", went: frontLock.withLock { went }, msInFront: frontLock.withLock { front },
    theirWindows: was.count, windowsMoved: was.filter { now[$0.key] != nil && now[$0.key] != $0.value }.count, moves: moves, displaysMoved: displaysMoved, awayMs: away.values.max() ?? 0, raised: raised, copies: NSPasteboard.general.changeCount - copiedAtFirst)
  print(String(decoding: try! JSONEncoder().encode(said), as: UTF8.self))
  exit(isBack ? 3 : 0)
}
private func looks() {
  let now = uptime()
  let passed = (now - last) * 1_000
  last = now
  if idle() + 1 < idleAtFirst + now - began { ends(isBack: true) }
  let displays = theirDisplays()
  for (id, first) in atFirst where displays[id] != first {
    let moved = "\(id): \(first) to \(displays[id].map { "\($0)" } ?? "nowhere")"
    if !displaysMoved.contains(where: { $0.hasPrefix(moved) }) { displaysMoved.append("\(moved), \(Int((now - began) * 1_000)) ms in") }
  }
  var (over, up) = ([CGRect](), Set<pid_t>())
  let desktops = desktops()
  let all = windows()
  // The displays changed while the windows were told of: where these are says nothing then.
  if theirDisplays() != displays { return }
  rises(all, now)
  for one in all {
    if let first = was[one.id], first != one.frame { away[one.id, default: 0] += passed }
    guard let before = at[one.id], before != one.frame else { continue }
    at[one.id] = one.frame
    let name = NSRunningApplication(processIdentifier: one.pid).map(programName) ?? "?"
    if moves.count < 200 { moves.append("\(name) \(one.id): \(before) to \(one.frame), \(Int((now - began) * 1_000)) ms in") }
  }
  for one in all where one.layer != dragging {
    defer { if one.isOpaque, one.layer == 0 { over.append(one.frame) } }
    guard !old.contains(one.pid), case let parts = parts(of: one, desktops, on: displays), !parts.isEmpty, let app = NSRunningApplication(processIdentifier: one.pid) else { continue }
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
}

/// By itself: the window server may take half a second to tell of the windows, and nobody was in front for that long then.
private let frontLock = NSLock()
/// Who was in front, one after the other, and from when on.
private var went: [String] = []
private let watching = Thread {
  var (at, last) = (uptime(), home)
  while true {
    let (now, pid) = (uptime(), frontPid())
    if let pid, pid != last {
      last = pid
      let name = NSRunningApplication(processIdentifier: pid).map(programName) ?? "?"
      frontLock.withLock { if went.count < 200 { went.append("\(name) \(Int((now - began) * 1_000))") } }
    }
    if let pid, pid != home {
      let name = NSRunningApplication(processIdentifier: pid).map(programName) ?? "?"
      frontLock.withLock { front[name, default: 0] += (now - at) * 1_000 }
    }
    at = now
    usleep(1_000)
  }
}
watching.qualityOfService = .userInteractive
watching.start()

signal(SIGTERM, SIG_IGN)
private var isOver = false
private let told = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
told.setEventHandler { isOver = true }
told.resume()
/// Nil where it was begun to go on by itself: whoever began it reads later what it wrote down.
private let asker = CommandLine.arguments.contains("beside") ? getppid() : nil
// What comes from here on is none of the person's.
print("ready")
fflush(stdout)
while true {
  RunLoop.main.run(until: Date() + 0.002)
  if isOver { ends(isBack: false) }
  // Nobody is left to hear it, and what looks on for nothing slows down whatever is tried next.
  if let asker, getppid() != asker { exit(0) }
  autoreleasepool(invoking: looks)
}
