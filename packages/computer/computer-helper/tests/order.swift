import AppKit

@main struct Asked {
  static func main() {
    func at(_ id: UInt32, _ pid: pid_t, _ x: Double, _ width: Double) -> Shown {
      Shown(id: id, pid: pid, frame: CGRect(x: x, y: 0, width: width, height: 100))
    }
    // The person is at 1; 2 is another application of theirs beside it, and 3 the one that is acted in.
    let (front, beside) = (at(1, 1, 0, 100), at(2, 2, 200, 100))
    let was = [front, beside]
    let looks: [(String, [Shown], [Shown])] = [
      ("over the front", was, [at(9, 3, 50, 100), front, beside]),
      ("over one beside", was, [front, at(9, 3, 250, 100), beside]),
      ("behind both", was, [front, beside, at(9, 3, 0, 400)]),
      ("where nothing is", was, [front, at(9, 3, 500, 100), beside]),
      ("over what the front hides", [at(1, 1, 0, 400), beside], [at(1, 1, 0, 400), at(9, 3, 200, 100), beside]),
      ("moved over", [front, beside, at(9, 3, 500, 100)], [front, at(9, 3, 250, 100), beside]),
      ("moved up beside", [front, beside, at(9, 3, 500, 100)], [front, at(9, 3, 500, 100), beside]),
      ("stays as it lay", [front, at(9, 3, 250, 100), beside], [front, at(9, 3, 250, 100), beside]),
      ("grows over it", [front, at(9, 3, 310, 50), beside], [front, at(9, 3, 250, 100), beside]),
    ]
    print(looks.map { "\($0): \(covers(3, from: $1, to: $2))" }.joined(separator: "\n"))
    func isTouch(_ looks: [Double], isGuarded: Bool, longest: Double = 0.02) -> Bool {
      var stay = Stay()
      // Between two that are far from each other others looked, and it was not in front.
      var before = 0.0
      return looks.reduce(false) { was, now in
        defer { before = now }
        return stay.isTouch(now, before: now - before < longest ? before : now - 0.008, isGuarded: isGuarded) || was
      }
    }
    print("in front for a moment: \(isTouch([1, 1.008], isGuarded: true))")
    print("for a moment, and their keys go to it: \(isTouch([1], isGuarded: false))")
    print("stays in front: \(isTouch((0..<12).map { 1 + Double($0) * 0.008 }, isGuarded: true))")
    print("stays while nobody could look: \(isTouch([1, 1.2], isGuarded: true, longest: 0.5))")
    print("comes again and again: \(isTouch([1, 1.3, 1.6, 1.9, 2.2], isGuarded: true))")
    print("comes now and then: \(isTouch([1, 4, 7, 10, 13], isGuarded: true))")
    let (one, other) = (Aim.hands(), Aim.hands())
    print("hands apart: \(one.sourceStateID != other.sourceStateID && one.sourceStateID != .combinedSessionState)")
    print("wheel holds nothing: \(Aim.wheel(from: one, x: 0, y: 5)?.flags == [])")
  }
}
