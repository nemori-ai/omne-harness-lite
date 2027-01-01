// The one program of this product that touches the applications of the person. It answers whoever started it, and what it
// sends goes to one application alone: no command moves the pointer or takes the front.
import AppKit

private let protocolVersion = 9
private enum Exit: Int32 {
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
/// A film, and whether it has begun: whoever comes while it begins is told of that, too.
private struct Running {
  let film: Film
  let begun: Task<Void, Error>
}

@MainActor final class Helper {
  private let channel: Channel
  private let pictures: Channel
  private var films: [String: Running] = [:]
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
  private let stage: Stage
  private let over = OverWindows()
  private let pointers = Pointers()
  private let awake: Woken
  private let person = PersonHands(DownBox(argument("box").map { $0 + ".person" }))

  init(_ channel: Channel, _ pictures: Channel, _ stops: Stops, _ box: LockBox, _ seat: SeatWatch, _ downs: DownBox, _ stage: Stage, _ awake: Woken) {
    (self.channel, self.pictures, self.stops, self.seat, self.downs, self.stage, self.awake) = (channel, pictures, stops, seat, downs, stage, awake)
    menu = StopMenu(stops, box) { channel.send($0) }
    windows = WindowBook(lanes, opensWebAddresses: { [apps] in apps.facts(of: $0)?.opensWebAddresses ?? false }, children: stage.children)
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
        person.lifts()
        Task.detached { [stage] in stage.recalls() }
        menu.recalls()
      }
      return (told, nil)
    case "guide": return (await guide(ask["permissions"] as? [String] ?? [], waitSeconds: 120), nil)
    case "apps": return (await Task.detached { [apps] in apps.all() }.value.map { ["app": $0.facts.told, "run": $0.run?.name as Any? ?? NSNull()] }, nil)
    case "windows":
      guard let run = Run(name: word("run")) else { throw Refused.gone }
      return (try await windows.windows(of: run), nil)
    case "there":
      return (Run(name: word("run")).map { windows.mayBeThere(word("number"), of: $0) } ?? false, nil)
    case "whereabouts": return (await whereabouts() as Any? ?? NSNull(), nil)
    case "site":
      return (await site(word("window")) as Any? ?? NSNull(), nil)
    case "look":
      let building = try await windows.stillBuilding(word("window"))
      let look = try await windows.ask(word("window")) { try Look(at: $0, under: under) }
      return ([
        "kind": "seen", "elements": look.elements, "complete": look.complete, "building": building,
      ], nil)
    case "glance":
      let number = try await windows.ask(word("window")) { $0.number }
      return (try await glance(at: number), nil)
    case "picture":
      let side = ask["longSide"] as? Double ?? 1568
      let id = word("window")
      let number = try await windows.ask(id) { $0.number }
      let taken = try await picture(of: number, longSide: side, asked: rectangle(ask["part"])) { [windows] in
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
      films[word("window")]?.film.rest()
      ends(word("window"))
    case "seen": films[word("window")]?.film.seen(ask["number"] as? Int ?? 0)
    case "use": try await use(ask)
    case "leaves":
      try await windows.ask(word("window")) { [stops, seat, person, downs, over, pointers, awake, stage] window in
        try person.leaves(Hand(window, batch: "person \(window.id)", stops: stops, seat: seat, downs: downs, over: over, pointers: pointers, awake: awake, staysAwake: stage.has(window.run)))
      }
    case "act": return (try await act(ask), nil)
    case "stage":
      guard let run = Run(name: word("run")) else { throw Refused.gone }
      let isForWindow = ask["window"] as? Bool ?? false
      return (await Task.detached { [stage] in stage.takes(run, forWindow: isForWindow) }.value.rawValue, nil)
    case "shows":
      stage.wants(ask["runs"] as? [String] ?? [])
      menu.shows(windows: ask["windows"] as? Int ?? 0, apps: ask["apps"] as? [String] ?? [])
    case "mark": menu.mark(word("lock"))
    case "unbox": menu.unbox(word("lock"))
    case "clear": menu.clear(word("lock"))
    // What the person does in the menu, for a test to do: the program in use does not hear it.
    case "press" where trial: guard menu.picks("全部熔断") else { throw Refused.gone }
    case "lift" where trial: guard menu.picks("全部解锁") else { throw Refused.gone }
    case "person" where trial: seat.personWent()
    case "screens": return (screens(but: stage.screen.id), nil)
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
      await Task.detached { [pointers] in pointers.marks() }.value
      let started = try await start(app, file, word("batch"), lanes, stops, seat, stage, waitMs: ask["waitMs"] as? Double ?? 0)
      return (["run": started.run.name, "cameForward": started.cameForward], nil)
    default: throw Unknown()
    }
    return (NSNull(), nil)
  }

  /// Whoever goes from one window to the next comes back often, and while one stream ends the system starts no other.
  private func ends(_ id: String) {
    guard let film = films[id]?.film else { return }
    Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(1500))
      guard !watched.contains(id) else { return }
      if forgets(film) { film.end() }
    }
  }
  @discardableResult private func forgets(_ film: Film) -> Bool {
    guard films[film.id]?.film === film else { return false }
    films[film.id] = nil
    return true
  }
  private func watch(_ id: String, pixels: Double) async throws {
    guard CGPreflightScreenCaptureAccess() else { throw Refused.withheld }
    watched.insert(id)
    if films[id] == nil {
      let window = try await windows.ask(id) { $0 }
      guard watched.contains(id) else { return }
      if films[id] == nil { films[id] = begins(window, pixels) }
    }
    guard let running = films[id] else { return }
    running.film.look(pixels: pixels)
    do { try await running.begun.value } catch {
      forgets(running.film)
      throw error
    }
  }
  private func begins(_ window: Window, _ pixels: Double) -> Running {
    let film = Film(window, over, pixels: pixels, send: { [pictures] in pictures.send($0, bytes: $1) }) { [weak self, id = window.id] in
      Task { @MainActor in
        if let film = self?.films[id]?.film, film.isOver { self?.forgets(film) }
      }
    }
    return Running(film: film, begun: Task { try await film.begin() })
  }

  /// The window the person is at, and how long they have touched nothing: by hand or from afar. What this helper sends goes to
  /// one process alone, and is not among what is counted here.
  private func whereabouts() async -> [String: Any]? {
    let pid = frontPid()
    guard let run = NSRunningApplication(processIdentifier: pid).flatMap({ Run($0) }),
      let front = inOrder().first(where: { $0.pid == pid }), let any = CGEventType(rawValue: ~0)
    else { return nil }
    let idle = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: any)
    let window = (try? await windows.under(front.id, of: run)) ?? front.id
    return ["run": run.name, "number": named(window, of: pid), "idleMs": Int(idle * 1000)]
  }

  /// What a person does in the picture is no batch of steps, and only their lock on everything keeps it back.
  private func use(_ ask: [String: Any]) async throws {
    guard AXIsProcessTrusted(), Aim.works else { throw Refused.withheld }
    let inputs = Sent(ask["inputs"] as? [[String: Any]] ?? [])
    try await windows.ask(ask["window"] as? String ?? "") { [stops, seat, person, downs, over, pointers, awake, stage] window in
      let batch = "person \(window.id)"
      if let kept = Unable(stops.begins(batch)) { throw kept }
      defer { stops.ends(batch) }
      seat.begins(batch, 0, on: window.run.pid)
      defer { seat.ends(on: window.run.pid) }
      try person.use(inputs.told, Hand(window, batch: batch, stops: stops, seat: seat, downs: downs, over: over, pointers: pointers, awake: awake, staysAwake: stage.has(window.run)))
    }
  }

  private func act(_ ask: [String: Any]) async throws -> [String: Any] {
    guard AXIsProcessTrusted(), Aim.works, let batch = ask["batch"] as? String, let step = ask["step"] as? [String: Any]
    else { throw Refused.withheld }
    let (told, number, marks) = (Sent([step]), ask["number"] as? Int ?? 0, ask["marks"] as? Bool ?? false)
    do {
      return try await windows.ask(ask["window"] as? String ?? "") { [stops, seat, downs, over, pointers, awake, stage, apps] window in
        if apps.facts(of: window.run)?.part == "settings", try !maySet(window, told.told[0]) { throw Unable.forThePerson }
        if let kept = Unable(stops.begins(batch)) { throw kept }
        defer { stops.ends(batch) }
        seat.begins(batch, number, on: window.run.pid)
        defer { seat.ends(on: window.run.pid) }
        var hand = Hand(window, batch: batch, stops: stops, seat: seat, downs: downs, over: over, pointers: pointers, awake: awake, staysAwake: stage.has(window.run))
        (hand.guarding, hand.inLine) = (stage.guarding, stage.inLine)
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
let stage = Stage(seat, argument("box"))
let awake = Woken(seat)
MainActor.assumeIsolated {
  Layout.now.follow()
  DisplaysChange.follow()
}
let helper = MainActor.assumeIsolated { Helper(channel, pictures, stops, box, seat, downs, stage, awake) }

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
  goes(within: 15) {
    let end = Date(timeIntervalSinceNow: 3)
    stops.endsAll(until: end)
    awake.endsAll()
    seat.rests(until: end)
    stage.endsAll()
    stage.screen.leaves()
    stage.letsGoOfKeys()
  }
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
