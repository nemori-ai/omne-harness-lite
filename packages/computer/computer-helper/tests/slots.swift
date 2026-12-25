import AppKit

@main struct Asked {
  static func main() {
    let screen = CGRect(x: 1000, y: 0, width: 2560, height: 1600)
    func told(_ box: CGRect) -> String { [box.minX, box.minY, box.width, box.height].map { "\(Int($0))" }.joined(separator: " ") }
    let common = CGSize(width: 800, height: 600)
    print((0..<5).map { told(slot($0, common, in: screen)) }.joined(separator: "\n"))
    print("larger than the screen:", told(slot(3, CGSize(width: 3840, height: 2100), in: screen)))
    print("far down the row: inside", (0..<200).allSatisfy { screen.contains(slot($0, common, in: screen)) })
  }
}
