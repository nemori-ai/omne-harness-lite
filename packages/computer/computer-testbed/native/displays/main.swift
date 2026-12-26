// The displays of a person, where the machine has none on or another number is asked for: displays that no wire goes to, for
// as long as this runs. A line `add <width> <height>` puts one beside those there are, `drop <which>` takes one away, by
// the order they came in, and `back <which>` brings it again; each is answered by where the displays of this machine are now.
import AppKit

private var own: [Int: CGVirtualDisplay] = [:]
private var sizes: [Int: (UInt32, UInt32)] = [:]
private var count = 0
/// Two of one number are one display to the system: whoever starts this beside another names where its numbers begin.
private let first = CommandLine.arguments.dropFirst().first.flatMap(UInt32.init) ?? 0x7000

private func online() -> [CGDirectDisplayID] {
  var (ids, found) = ([CGDirectDisplayID](repeating: 0, count: 32), UInt32(0))
  CGGetOnlineDisplayList(32, &ids, &found)
  return ids.prefix(Int(found)).sorted()
}
private func says() {
  let all = online().map { id -> [String: Any] in
    let box = CGDisplayBounds(id)
    return [
      "id": Int(id), "main": CGDisplayIsMain(id) != 0, "own": own.first { $0.value.displayID == id }?.key as Any? ?? NSNull(),
      "vendor": Int(CGDisplayVendorNumber(id)), "at": [box.minX, box.minY, box.width, box.height],
    ]
  }
  print(String(decoding: try! JSONSerialization.data(withJSONObject: all, options: .sortedKeys), as: UTF8.self))
  fflush(stdout)
}
private func adds(_ which: Int, _ width: UInt32, _ height: UInt32) {
  let what = CGVirtualDisplayDescriptor()
  what.name = "Trial Display"
  (what.maxPixelsWide, what.maxPixelsHigh) = (width, height)
  what.sizeInMillimeters = CGSize(width: 25.4 * Double(width) / 110, height: 25.4 * Double(height) / 110)
  (what.whitePoint, what.redPrimary) = (CGPoint(x: 0.3125, y: 0.3291), CGPoint(x: 0.6797, y: 0.3203))
  (what.greenPrimary, what.bluePrimary) = (CGPoint(x: 0.2559, y: 0.6983), CGPoint(x: 0.1494, y: 0.0557))
  sizes[which] = (width, height)
  (what.vendorID, what.productID, what.serialNum) = (0x0505, 0x5680, first + UInt32(which))
  what.queue = .global(qos: .userInitiated)
  let settings = CGVirtualDisplaySettings()
  settings.modes = [CGVirtualDisplayMode(width: width, height: height, refreshRate: 60)]
  guard let display = CGVirtualDisplay(descriptor: what), display.apply(settings) else { return }
  own[which] = display
  for _ in 0..<200 where !online().contains(display.displayID) { usleep(10_000) }
}

Thread {
  while let line = readLine() {
    let words = line.split(separator: " ").map(String.init)
    DispatchQueue.main.sync {
      switch words.first {
      case "add":
        count += 1
        adds(count, UInt32(words[1])!, UInt32(words[2])!)
      case "back":
        let which = Int(words[1])!
        adds(which, sizes[which]!.0, sizes[which]!.1)
      case "drop": own[Int(words[1])!] = nil
      default: break
      }
    }
    // The system goes on putting them in their places for a while.
    usleep(700_000)
    DispatchQueue.main.sync(execute: says)
  }
  exit(0)
}.start()
RunLoop.main.run()
