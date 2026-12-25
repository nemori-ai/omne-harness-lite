import Foundation
import IOKit.pwr_mgt

/// Keeps the screens on: once they go dark the desktop locks, and nothing can be looked at or done any more.
final class Awake {
  private var held: IOPMAssertionID?

  func holds(_ wanted: Bool) {
    if !wanted, let held {
      IOPMAssertionRelease(held)
      self.held = nil
    }
    guard wanted, held == nil else { return }
    var id: IOPMAssertionID = 0
    let kind = kIOPMAssertPreventUserIdleDisplaySleep as CFString
    let taken = IOPMAssertionCreateWithName(kind, IOPMAssertionLevel(kIOPMAssertionLevelOn), "omne is using applications on this Mac" as CFString, &id)
    if taken == kIOReturnSuccess { held = id }
  }
}
