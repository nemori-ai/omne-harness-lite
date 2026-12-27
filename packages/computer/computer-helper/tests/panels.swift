import Foundation

@main struct Asked {
  /// Begins a program that calls itself what the one of the system is called, from a place that anybody may write to.
  static func main() throws {
    let place = FileManager.default.temporaryDirectory.appendingPathComponent("panels-\(getpid())/AppKit.framework")
    defer { try? FileManager.default.removeItem(at: place.deletingLastPathComponent()) }
    try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
    let named = place.appendingPathComponent("com.apple.appkit.xpc.openAndSavePanelService")
    try FileManager.default.copyItem(at: URL(fileURLWithPath: "/bin/sleep"), to: named)
    let run = try Process.run(named, arguments: ["5"])
    defer { run.terminate() }
    print("one of that name runs:", program(of: run.processIdentifier) != nil)
    print("one of that name:", drawsPanels(run.processIdentifier))
    print("this one:", drawsPanels(getpid()))
    print("nobody:", drawsPanels(0))
  }
}
