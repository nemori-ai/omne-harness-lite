import AppKit

@main struct Asked {
  static func main() {
    let screen = CGRect(x: 1000, y: 0, width: 2560, height: 1600)
    func told(_ box: CGRect) -> String { [box.minX, box.minY, box.width, box.height].map { "\(Int($0))" }.joined(separator: " ") }
    let common = CGSize(width: 800, height: 600)
    var there: [CGRect] = []
    for _ in 0..<5 { there.append(slot(common, in: screen, beside: there)) }
    print(there.map(told).joined(separator: "\n"))
    print("larger than the screen:", told(slot(CGSize(width: 3840, height: 2100), in: screen, beside: [])))
    // Windows of any size come and go, a thousand times over: where one goes is no matter of how many there were.
    let sizes = [common, CGSize(width: 640, height: 480), CGSize(width: 230, height: 408), CGSize(width: 1000, height: 650)]
    var (isInside, hidden) = (true, 0)
    there = []
    for nth in 0..<1_000 {
      if there.count == 12 { there.remove(at: nth * 7 % 12) }
      let one = slot(sizes[nth * 5 % 4], in: screen, beside: there)
      isInside = isInside && screen.contains(one)
      if there.contains(where: { $0.contains(one) || one.contains($0) }) { hidden += 1 }
      there.append(one)
    }
    print("after a thousand: inside \(isInside), hidden \(hidden)")
  }
}
