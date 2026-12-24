// What a window holds, written down whenever it is something else, and set back by an order a trial leaves beside its log.
import AppKit

@MainActor final class Ledger {
  private let holds: () -> [String: Any]
  private var last = Data()
  private var orders: DispatchSourceSignal?
  /// Left alone behind other windows the application would be put to sleep, and would tell too late what it holds.
  private let awake = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .latencyCritical], reason: "a trial")

  init(holds: @escaping () -> [String: Any], obey: @escaping ([String: Any]) -> Void) {
    self.holds = holds
    signal(SIGUSR2, SIG_IGN)
    let asked = DispatchSource.makeSignalSource(signal: SIGUSR2, queue: .main)
    asked.setEventHandler { [self] in
      MainActor.assumeIsolated {
        let order = Ledger.order()
        obey(order)
        log.write("reset", ["n": order["n"] ?? 0, "holds": self.holds()])
      }
    }
    asked.resume()
    orders = asked
    let timer = Timer(timeInterval: 0.02, repeats: true) { [self] _ in MainActor.assumeIsolated { look() } }
    RunLoop.main.add(timer, forMode: .common)
  }

  func look() {
    let now = holds()
    guard let word = try? JSONSerialization.data(withJSONObject: now, options: [.sortedKeys]), word != last else { return }
    last = word
    log.write("state", ["holds": now])
  }

  private static func order() -> [String: Any] {
    let left = URL(fileURLWithPath: (argument("log") ?? "") + ".order")
    guard let data = try? Data(contentsOf: left) else { return [:] }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
  }
}

/// Counted from the top left corner of the main screen, as the system counts windows; AppKit counts from the bottom.
@MainActor func place(_ window: NSWindow, _ box: CGRect) {
  let top = NSScreen.screens[0].frame.maxY
  window.setFrame(NSRect(x: box.minX, y: top - box.maxY, width: box.width, height: box.height), display: true)
}
@MainActor func placeOf(_ window: NSWindow) -> [Double] {
  let (box, top) = (window.frame, NSScreen.screens[0].frame.maxY)
  return [box.minX, top - box.maxY, box.width, box.height]
}
func wantedPlace() -> CGRect {
  CGRect(x: number("left", 340), y: number("top", 120), width: number("width", 460), height: number("height", 400))
}
