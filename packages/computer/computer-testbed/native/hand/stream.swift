// Whether a window can be watched live: the pictures the system gives of it, what they show, and what they cost.
import AppKit
import ScreenCaptureKit
import VideoToolbox

/// The count a ticking window shows is read out of the picture itself: a row of squares, a black one for each bit set.
struct Squares {
  let (x, y): (Double, Double)
  static let (count, side) = (12, 10.0)

  func read(_ picture: CVPixelBuffer, dense: Double) -> Int? {
    CVPixelBufferLockBaseAddress(picture, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(picture, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(picture) else { return nil }
    let row = Int((y + Self.side / 2) * dense)
    guard row < CVPixelBufferGetHeight(picture) else { return nil }
    let bytes = base.advanced(by: row * CVPixelBufferGetBytesPerRow(picture)).assumingMemoryBound(to: UInt8.self)
    var n = 0
    for bit in 0..<Self.count {
      let at = Int((x + (Double(bit) + 0.5) * Self.side) * dense)
      guard at < CVPixelBufferGetWidth(picture) else { return nil }
      if bytes[at * 4 + 1] < 128 { n |= 1 << bit }
    }
    return n
  }
}

final class Watcher: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
  private let squares: Squares
  private let dense: Double
  private let queue = DispatchQueue(label: "pictures", qos: .userInteractive)
  private var stream: SCStream?
  private var encoder: VTCompressionSession?
  private var shown = 0

  init(squares: Squares, dense: Double) { (self.squares, self.dense) = (squares, dense) }

  func start(_ window: SCWindow) async throws {
    let settings = SCStreamConfiguration()
    settings.width = Int(window.frame.width * dense) & ~1
    settings.height = Int(window.frame.height * dense) & ~1
    settings.minimumFrameInterval = CMTime(value: 1, timescale: 60)
    settings.pixelFormat = kCVPixelFormatType_32BGRA
    settings.showsCursor = false
    settings.ignoreShadowsSingleWindow = true
    settings.queueDepth = 4
    VTCompressionSessionCreate(
      allocator: nil, width: Int32(settings.width), height: Int32(settings.height), codecType: kCMVideoCodecType_H264,
      encoderSpecification: [kVTVideoEncoderSpecification_EnableLowLatencyRateControl: true] as CFDictionary,
      imageBufferAttributes: nil, compressedDataAllocator: nil, outputCallback: nil, refcon: nil,
      compressionSessionOut: &encoder)
    if let encoder {
      VTSessionSetProperty(encoder, key: kVTCompressionPropertyKey_RealTime, value: kCFBooleanTrue)
      VTSessionSetProperty(encoder, key: kVTCompressionPropertyKey_AllowFrameReordering, value: kCFBooleanFalse)
      VTCompressionSessionPrepareToEncodeFrames(encoder)
    }
    let made = SCStream(filter: SCContentFilter(desktopIndependentWindow: window), configuration: settings, delegate: self)
    try made.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
    log.write("asked")
    try await made.startCapture()
    log.write("started")
    stream = made
  }
  func stop() async {
    try? await stream?.stopCapture()
    log.write("ended")
  }
  func stream(_: SCStream, didStopWithError error: Error) { log.write("broke", ["why": "\(error)"]) }

  func stream(_: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of _: SCStreamOutputType) {
    let notes = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]]
    let status = notes?.first?[.status] as? Int ?? -1
    guard status == SCFrameStatus.complete.rawValue, let picture = sample.imageBuffer else {
      return log.write("no-picture", ["status": status])
    }
    let n = squares.read(picture, dense: dense) ?? -1
    log.write("picture", ["n": n])
    guard let encoder else { return }
    shown += 1
    VTCompressionSessionEncodeFrame(
      encoder, imageBuffer: picture, presentationTimeStamp: CMTime(value: CMTimeValue(shown), timescale: 60),
      duration: .invalid, frameProperties: nil, infoFlagsOut: nil
    ) { status, _, made in
      log.write("coded", ["n": n, "ok": status == noErr, "bytes": made?.totalSampleSize ?? 0])
    }
  }
}

private func usedMs() -> Double {
  var used = rusage()
  getrusage(RUSAGE_SELF, &used)
  func ms(_ time: timeval) -> Double { Double(time.tv_sec) * 1000 + Double(time.tv_usec) / 1000 }
  return ms(used.ru_utime) + ms(used.ru_stime)
}
/// What stands in the menu bar, to see whether watching adds anything to it.
private func inTheBar() -> [String] {
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
  return all.filter { $0[kCGWindowLayer as String] as? Int == Int(CGWindowLevelForKey(.statusWindow)) }
    .map { "\($0[kCGWindowOwnerName as String] ?? "") \($0[kCGWindowNumber as String] ?? 0)" }
}

/// The ordinary windows in the order they lie in: watching adds a mark of the system to the application that is watched.
private func inOrder() -> [[String: Any]] {
  let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
  return all.filter { $0[kCGWindowLayer as String] as? Int == 0 }.map { one in
    let bounds = (one[kCGWindowBounds as String] as? [String: Double]) ?? [:]
    return [
      "id": one[kCGWindowNumber as String] ?? 0, "pid": one[kCGWindowOwnerPID as String] ?? 0,
      "size": [bounds["Width"] ?? 0, bounds["Height"] ?? 0],
    ]
  }
}

func watchLive(_ id: CGWindowID, squares: Squares, for seconds: Double) async throws {
  let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
  guard let window = content.windows.first(where: { $0.windowID == id }) else {
    return log.write("stopped", ["why": "no such window"])
  }
  let (before, lay) = (inTheBar(), inOrder().compactMap { $0["id"] as? Int })
  let watcher = Watcher(squares: squares, dense: Double(SCContentFilter(desktopIndependentWindow: window).pointPixelScale))
  try await watcher.start(window)
  try await Task.sleep(for: .seconds(1))
  let (from, used) = (nowNs(), usedMs())
  try await Task.sleep(for: .seconds(seconds))
  let took = Double(nowNs() - from) / 1e6
  log.write("cost", ["share": (usedMs() - used) / took, "ms": took])
  let added = inTheBar().filter { !before.contains($0) }
  log.write("bar", ["added": added.map { String($0.split(separator: " ").dropLast().joined(separator: " ")) }])
  let now = inOrder()
  let new = now.enumerated().filter { !lay.contains($1["id"] as? Int ?? 0) }.map { at, one in
    one.merging(["at": at]) { mine, _ in mine }
  }
  log.write("marks", ["new": new, "watchedAt": now.firstIndex { $0["id"] as? Int == Int(id) } as Any? ?? NSNull()])
  await watcher.stop()
}
