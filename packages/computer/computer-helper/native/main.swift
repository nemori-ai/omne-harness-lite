// The one program of this product that touches the applications of the person. It answers whoever started it, and has no
// command that sends a key, a click or a move.
import AppKit

private let protocolVersion = 3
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
  private let lock = DesktopLock()
  private let apps = AppBook()
  private let lanes = Lanes()
  private let windows: WindowBook

  init(_ channel: Channel) {
    self.channel = channel
    windows = WindowBook(lanes) { [apps] in apps.facts(of: $0)?.opensWebAddresses ?? false }
    // Read once ahead of being asked: the first reading waits for the disk, the later ones do not.
    Task.detached { [apps] in _ = apps.all() }
  }

  func heard(_ line: Data) {
    guard let ask = try? JSONSerialization.jsonObject(with: line) as? [String: Any], let id = ask["ask"] as? Int else { return }
    guard let name = ask["do"] as? String else { return channel.send(["ask": id, "failed": "unreadable"]) }
    Task { @MainActor in
      do {
        let (answer, bytes) = try await perform(name, ask)
        var told: [String: Any] = ["ask": id, "answer": answer]
        if let bytes { told["bytes"] = bytes.count }
        channel.send(told, bytes: bytes)
      } catch let refused as Refused {
        channel.send(["ask": id, "answer": refused.rawValue])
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
    case "readiness": return (readiness(lock), nil)
    case "guide": return (await guide(ask["permissions"] as? [String] ?? [], waitSeconds: 120), nil)
    case "apps": return (await Task.detached { [apps] in apps.all() }.value.map { ["app": $0.facts.told, "run": $0.run?.name as Any? ?? NSNull()] }, nil)
    case "windows":
      guard let run = Run(name: word("run")) else { throw Refused.gone }
      return (try await windows.windows(of: run), nil)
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
      return (["width": taken.width, "height": taken.height], taken.png)
    case "screens": return (screens(), nil)
    case "shown": return (await Task.detached { [apps] in Sent(shown(apps)) }.value.told, nil)
    case "frame":
      guard let part = rectangle(ask["part"]) else { throw Refused.gone }
      let taken = try await frame(of: word("screen"), part: part, only: ask["windows"] as? [String] ?? [])
      return (["width": taken.width, "height": taken.height], taken.png)
    case "start":
      guard let app = apps.facts(key: word("app")) else { throw StartRefused.failed }
      let started = try await start(app, lanes, waitMs: ask["waitMs"] as? Double ?? 0)
      return (["run": started.run.name, "cameForward": started.cameForward], nil)
    default: throw Unknown()
    }
  }

  /// Nil also where nobody can tell.
  private func site(_ window: String) async -> String? {
    guard (try? await windows.stillBuilding(window)) != nil else { return nil }
    return try? await windows.ask(window) { try siteShown(in: $0.element) }
  }
}

guard let path = argument("socket"), let token = argument("token") else { Exit.arguments.now() }
guard let channel = Channel(path: path) else { Exit.noChannel.now() }
limitEveryQuestion()
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let helper = MainActor.assumeIsolated { Helper(channel) }
channel.listen(
  { line in DispatchQueue.main.async { MainActor.assumeIsolated { helper.heard(line) } } },
  closed: { Exit.disconnected.now() })
channel.send(["event": "ready", "protocol": protocolVersion, "token": token])
app.run()
