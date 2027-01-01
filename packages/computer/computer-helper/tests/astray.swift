import AppKit

/// Gives an application to the desktop that the person sees, as one is that the system took from its own.
@main struct Asked {
  static func main() {
    guard let theirs = Desktops.shown(on: CGMainDisplayID()) else { return print("no desktop") }
    for pid in CommandLine.arguments.dropFirst().compactMap({ pid_t($0) }) { Desktops.give(pid, to: theirs) }
    print("ready")
  }
}
