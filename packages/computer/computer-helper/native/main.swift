// The one program of this product that touches the applications of the person. It answers whoever started it, and what it
// sends goes to one application alone: no command moves the pointer, and one alone takes the front, `present`, for a window
// the person has pressed for.
import AppKit

private let protocolVersion = 7
private let trial = Bundle.main.bundleIdentifier == trialBundle
private enum Exit: Int32 {
  case disconnected = 0
  case arguments = 64
  case noChannel = 69
  func now() -> Never { _exit(rawValue) }
}

private func rectangle(_ told: Any?) -> CGRect? {
  guard let sides = told as? [String: Double], let x = sides["x"], let y = sides["y"], let width = sides["width"],
    let height = sides["height"]
  else { return nil }
  return CGRect(x: x, y: y, width: width, height: height)
}

private func argument(_ name: String) -> String? {
  let all = CommandLine.arguments
  guard let at = all.firstIndex(of: "--" + name), at + 1 < all.count else { return nil }
  return all[at + 1]
}

/// What was read apart from the main thread: nobody else has it once it is handed over.
private struct Sent: @unchecked Sendable {
  let told: [[String: Any]]
  init(_ told: [[String: Any]]) { self.told = told }
}

private struct Unknown: Error {}

@MainActor final class Helper {
  private let channel: Channel
  private let pictures: Channel
  private var films: [String: Film] = [:]
  private var watched: Set<String> = []
  private let began = ProcessInfo.processInfo.systemUptime
  private let lock = DesktopLock()
  private var hasTakenOver = false
  private let apps = AppBook()
  private let lanes = Lanes()
  private let stops: Stops
  private let menu: StopMenu
  private let windows: WindowBook
  private let seat: SeatWatch
  private let downs: DownBox

  init(_ channel: Channel, _ pictures: Channel, _ stops: Stops, _ box: LockBox, _ seat: SeatWatch, _ downs: DownBox) {
    (self.channel, self.pictures, self.stops, self.seat, self.downs) = (channel, pictures, stops, seat, downs)
    menu = StopMenu(stops, box) { channel.send($0) }
    windows = WindowBook(lanes) { [apps] in apps.facts(of: $0)?.opensWebAddresses ?? false }
    // Read once ahead of being asked: the first reading waits for the disk, the later ones do not.
    Task.detached { [apps] in _ = apps.all() }
  }

  func pressesStop() { menu.stopAll() }

  func heard(_ line: Data) {
    guard let ask = try? JSONSerialization.jsonObject(with: line) as? [String: Any], let id = ask["ask"] as? Int else { return }
    guard let name = ask["do"] as? String else { return channel.send(["ask": id, "failed": "unreadable"]) }
    Task { @MainActor in
      do {
        let (answer, bytes) = try await perform(name, ask)
        channel.send(["ask": id, "answer": answer], bytes: bytes)
      } catch let refused as Refused {
        channel.send(["ask": id, "answer": refused.rawValue])
      } catch let unable as Unable {
        channel.send(["ask": id, "answer": ["kind": "refused", "why": unable.rawValue]])
      } catch let broken as BrokenOff {
        channel.send(["ask": id, "answer": ["kind": "broken-off", "why": broken.why as Any? ?? NSNull()]])
      } catch let refused as StartRefused {
        channel.send(["ask": id, "answer": refused.rawValue])
      } catch is Unknown {
        channel.send(["ask": id, "failed": "unknown-command"])
      } catch {
        fputs("\(name) failed: \((error as NSError).domain) \((error as NSError).code)\n", stderr)
        channel.send(["ask": id, "failed": "failed"])
      }
    }
  }

  private func perform(_ name: String, _ ask: [String: Any]) async throws -> (Any, Data?) {
    func word(_ field: String) -> String { ask[field] as? String ?? "" }
    let under = ask["under"] as? String
    switch name {
    case "ping": return (NSNull(), nil)
    case "readiness":
      let told = await readinessOnceFree(lock, since: began)
      if !hasTakenOver, lock.isHeld {
        hasTakenOver = true
        // Nobody else is at the desktop any more: what the helper before this one left is seen to first.
        downs.lifts()
        menu.recalls()
      }
      return (told, nil)
    case "guide": return (await guide(ask["permissions"] as? [String] ?? [], waitSeconds: 120), nil)
    case "apps": return (await Task.detached { [apps] in apps.all() }.value.map { ["app": $0.facts.told, "run": $0.run?.name as Any? ?? NSNull()] }, nil)
    case "windows":
      guard let run = Run(name: word("run")) else { throw Refused.gone }
      return (try await windows.windows(of: run), nil)
    case "whereabouts": return (whereabouts() as Any? ?? NSNull(), nil)
    case "site":
      return (await site(word("window")) as Any? ?? NSNull(), nil)
    case "look":
      let building = try await windows.stillBuilding(word("window"))
      let look = try await windows.ask(word("window")) { try Look(at: $0, under: under) }
      return ([
        "kind": "seen", "elements": look.elements, "complete": look.complete, "building": building,
      ], nil)
    case "picture":
      let side = ask["longSide"] as? Double ?? 1568
      let id = word("window")
      let number = try await windows.ask(id) { $0.number }
      let taken = try await picture(of: number, longSide: side) { [windows] in
        // A page that has only begun to tell of itself has not told of its passwords.
        if try await windows.stillBuilding(id) { throw Refused.passwordsUnsure }
        return try await windows.ask(id) { try Places(in: $0, of: under) }
      }
      let part = ["x": taken.part.minX, "y": taken.part.minY, "width": taken.part.width, "height": taken.part.height]
      let answer: [String: Any] = [
        "width": taken.width, "height": taken.height, "part": part, "window": [taken.window.width, taken.window.height],
      ]
      return (answer, taken.png)
    case "watch": try await watch(word("window"), pixels: ask["pixels"] as? Double ?? 1)
    case "unwatch":
      watched.remove(word("window"))
      films[word("window")]?.rest()
      ends(word("window"))
    case "seen": films[word("window")]?.seen(ask["number"] as? Int ?? 0)
    case "present": return (["came": try await present(word("window"))], nil)
    case "act": return (try await act(ask), nil)
    case "shows": menu.shows(windows: ask["windows"] as? Int ?? 0, apps: ask["apps"] as? [String] ?? [])
    case "mark": menu.mark(word("lock"))
    case "unbox": menu.unbox(word("lock"))
    case "clear": menu.clear(word("lock"))
    // What the person does in the menu, for a test to do: the program in use does not hear it.
    case "press" where trial: guard menu.picks("全部熔断") else { throw Refused.gone }
    case "lift" where trial: guard menu.picks("全部解锁") else { throw Refused.gone }
    case "person" where trial: seat.personWent()
    case "screens": return (screens(), nil)
    case "shown": return (await Task.detached { [apps] in Sent(shown(apps)) }.value.told, nil)
    case "frame":
      guard let part = rectangle(ask["part"]) else { throw Refused.gone }
      let taken = try await frame(of: word("screen"), part: part, only: ask["windows"] as? [String] ?? [])
      return (["width": taken.width, "height": taken.height], taken.png)
    case "file":
      let path = word("path")
      let told = await Task.detached { [apps] in Sent([FileFacts(path, apps)?.told ?? [:]]) }.value.told[0]
      if told.isEmpty { throw Refused.gone }
      return (told, nil)
    case "start":
      guard let app = apps.facts(key: word("app")) else { throw StartRefused.failed }
      let file = (ask["file"] as? [String: String]).flatMap { told in
        told["path"].flatMap { path in told["id"].map { FileToOpen(url: URL(fileURLWithPath: path), id: $0) } }
      }
      let started = try await start(app, file, word("batch"), lanes, stops, seat, waitMs: ask["waitMs"] as? Double ?? 0)
      return (["run": started.run.name, "cameForward": started.cameForward], nil)
    default: throw Unknown()
    }
    return (NSNull(), nil)
  }

  /// Whoever goes from one window to the next comes back often, and while one stream ends the system starts no other.
  private func ends(_ id: String) {
    guard let film = films[id] else { return }
    Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(1500))
      guard films[id] === film, !watched.contains(id) else { return }
      films.removeValue(forKey: id)?.end()
    }
  }
  private func watch(_ id: String, pixels: Double) async throws {
    guard CGPreflightScreenCaptureAccess() else { throw Refused.withheld }
    watched.insert(id)
    if let film = films[id] { return film.look(pixels: pixels) }
    let window = try await windows.ask(id) { $0 }
    guard watched.contains(id) else { return }
    if let film = films[id] { return film.look(pixels: pixels) }
    let film = Film(window, pixels: pixels) { [pictures] in pictures.send($0, bytes: $1) }
    films[id] = film
    do { try await film.begin() } catch {
      if films[id] === film { films[id] = nil }
      throw error
    }
  }

  private func present(_ id: String) async throws -> String {
    guard AXIsProcessTrusted() else { return "not-shown" }
    do {
      return try await windows.ask(id) { [seat] window in comesForward(window, seat) ? "shown" : "not-shown" }
    } catch Refused.gone { return "gone" } catch is Refused { return "not-shown" }
  }

  private func act(_ ask: [String: Any]) async throws -> [String: Any] {
    guard AXIsProcessTrusted(), Aim.works, let batch = ask["batch"] as? String, let step = ask["step"] as? [String: Any]
    else { throw Refused.withheld }
    let (told, number, marks) = (Sent([step]), ask["number"] as? Int ?? 0, ask["marks"] as? Bool ?? false)
    do {
      return try await windows.ask(ask["window"] as? String ?? "") { [stops, seat, downs, apps] window in
        if apps.facts(of: window.run)?.part == "settings", try !maySet(window, told.told[0]) { throw Unable.forThePerson }
        if let kept = Unable(stops.begins(batch)) { throw kept }
        defer { stops.ends(batch) }
        seat.begins(batch, number, on: window.run.pid)
        defer { seat.ends(on: window.run.pid) }
        var hand = Hand(window, batch: batch, stops: stops, seat: seat, downs: downs)
        let before = marks ? hand.landed(told.told[0]) : nil
        func at() -> [String: Any] {
          guard marks, let place = hand.landed(told.told[0]) ?? before else { return [:] }
          return ["at": place]
        }
        do {
          let came = try hand.take(told.told[0])
          return came == .already ? ["kind": "already"] : at().merging(["kind": "sent", "kept": came == .kept]) { $1 }
        } catch let broken as BrokenOff {
          return at().merging(["kind": "broken-off", "why": broken.why as Any? ?? NSNull()]) { $1 }
        }
      }
    } catch let none as NoSuchChoice {
      return ["kind": "refused", "why": "no-such-choice", "has": none.has, "more": none.more]
    } catch let refused as Refused {
      return ["kind": "refused", "why": refused.rawValue]
    }
  }

  /// Nil also where nobody can tell.
  private func site(_ window: String) async -> String? {
    guard (try? await windows.stillBuilding(window)) != nil else { return nil }
    return try? await windows.ask(window) { try siteShown(in: $0.element) }
  }
}

guard let path = argument("socket"), let token = argument("token") else { Exit.arguments.now() }
guard let channel = Channel(path: path), let pictures = Channel(path: path) else { Exit.noChannel.now() }
limitEveryQuestion()
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let stops = Stops()
let box = LockBox(argument("box"))
let boxed = box.all
let downs = DownBox(argument("box"))
/// What a trial writes over is not what the person copied.
private let clipboard = trial ? NSPasteboard(name: NSPasteboard.Name("test.computer-testbed")) : .general
let seat = SeatWatch(clipboard) { channel.send($0) }
MainActor.assumeIsolated { Layout.now.follow() }
let helper = MainActor.assumeIsolated { Helper(channel, pictures, stops, box, seat, downs) }

/// Taken on the thread that listens: a stop waits for no answer of an application, and for nothing the main thread does.
@Sendable private func halted(_ line: Data) -> Bool {
  guard let ask = try? JSONSerialization.jsonObject(with: line) as? [String: Any], ask["do"] as? String == "halt",
    let id = ask["ask"] as? Int, let batch = ask["batch"] as? String
  else { return false }
  stops.halt(batch)
  DispatchQueue.global(qos: .userInteractive).async {
    stops.rests(batch)
    channel.send(["ask": id, "answer": NSNull()])
  }
  return true
}
/// What is held down goes up and what was taken goes back before this program goes, or nobody would see to it.
@Sendable private func leaves() {
  let end = Date(timeIntervalSinceNow: 3)
  stops.endsAll(until: end)
  seat.rests(until: end)
  Exit.disconnected.now()
}
channel.listen(
  { line in
    guard !halted(line) else { return }
    DispatchQueue.main.async { MainActor.assumeIsolated { helper.heard(line) } }
  },
  closed: leaves)
signal(SIGTERM, SIG_IGN)
private let ended = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global(qos: .userInteractive))
ended.setEventHandler(handler: leaves)
ended.resume()
// A test presses the stop from outside: whoever this program works for is not there to pass it on.
private let pressed = DispatchSource.makeSignalSource(signal: SIGUSR1, queue: .main)
if trial {
  signal(SIGUSR1, SIG_IGN)
  pressed.setEventHandler { MainActor.assumeIsolated { helper.pressesStop() } }
  pressed.resume()
}
pictures.send(["event": "pictures", "protocol": protocolVersion, "token": token])
channel.send(["event": "ready", "protocol": protocolVersion, "token": token, "boxed": boxed])
app.run()
