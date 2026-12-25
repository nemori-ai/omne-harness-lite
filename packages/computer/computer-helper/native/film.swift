// A window as it changes, for a person to look at: the system gives its pictures, also while it lies under others, and they
// are encoded once for all who watch. They leave by a line of their own, so that no answer waits behind them.
import CoreGraphics
import ScreenCaptureKit
import VideoToolbox

private let inFlight = 3
/// So many pictures without a change, and what motion left coarse is sent once more, fine.
private let atRest = 7
/// After a second without one, only one picture in four is compared with the one before.
private let (asleep, naps) = (60, 4)

/// The windows the system lets be taken, as it told of them before: it takes a while to tell of all.
@MainActor private enum Shareable {
  private static var known: [CGWindowID: SCWindow] = [:]
  static func window(_ number: CGWindowID) async throws -> SCWindow? {
    if let window = known[number] { return window }
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
    known = Dictionary(content.windows.map { ($0.windowID, $0) }, uniquingKeysWith: { first, _ in first })
    return known[number]
  }
}

/// Everything here happens on one queue, on which the system also brings the pictures.
final class Film: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
  let id: String
  private let number: CGWindowID
  private let send: @Sendable ([String: Any], Data?) -> Void
  private let queue = DispatchQueue(label: "film", qos: .userInteractive)
  private var stream: SCStream?
  private var encoder: VTCompressionSession?
  private static let beside = CGColor(gray: 0.5, alpha: 1)
  private var size = (width: 0, height: 0)
  private var pixels: Double
  private var last: CVPixelBuffer?
  private var owed = false
  private var made = 0
  private var flying: Set<Int> = []
  private var wantsKey = true
  private var unchanged = 0
  private var over = false
  private var rests = false
  private let broke: @Sendable () -> Void

  init(
    _ window: Window, pixels: Double, send: @escaping @Sendable ([String: Any], Data?) -> Void, broke: @escaping @Sendable () -> Void
  ) {
    (id, number, self.pixels, self.send, self.broke) = (window.id, window.number, pixels, send, broke)
  }

  func begin() async throws {
    guard let window = try await Shareable.window(number) else { throw Refused.gone }
    let made = SCStream(filter: SCContentFilter(desktopIndependentWindow: window), configuration: queue.sync { fitted() }, delegate: self)
    queue.async { [self] in warms() }
    try made.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
    try await made.startCapture()
    let late = queue.sync { () -> Bool in
      stream = made
      // Whoever came meanwhile may see more of it than the one it was begun for.
      if !over { refit() }
      return over
    }
    if late { try? await made.stopCapture() }
  }
  /// Whoever watches starts anew: the next picture stands on its own.
  func look(pixels: Double) {
    queue.async { [self] in
      rests = false
      (wantsKey, owed, flying) = (true, true, [])
      if pixels != self.pixels {
        self.pixels = pixels
        refit()
      }
      settles()
    }
  }
  func seen(_ picture: Int) {
    queue.async { [self] in
      flying = flying.filter { $0 > picture }
      settles()
    }
  }
  var isOver: Bool { queue.sync { over } }
  func rest() { queue.async { [self] in rests = true } }
  func end() { queue.async { [self] in close() } }

  private func close() {
    over = true
    if let encoder { VTCompressionSessionInvalidate(encoder) }
    let ending = stream
    (encoder, last, stream) = (nil, nil, nil)
    Task { try? await ending?.stopCapture() }
  }

  /// As large as the window is now, and no wider than whoever looks can see.
  private func fitted() -> SCStreamConfiguration {
    let all = CGWindowListCopyWindowInfo([.optionIncludingWindow], number) as? [[String: Any]]
    let sides = all?.first?[kCGWindowBounds as String] as? [String: Double]
    let (width, height) = (max(sides?["Width"] ?? 1, 1), max(sides?["Height"] ?? 1, 1))
    let scale = min(pixels / width, 2)
    size = (max(Int(width * scale) & ~1, 2), max(Int(height * scale) & ~1, 2))
    let settings = SCStreamConfiguration()
    (settings.width, settings.height) = size
    settings.minimumFrameInterval = CMTime(value: 1, timescale: 60)
    settings.pixelFormat = kCVPixelFormatType_32BGRA
    settings.scalesToFit = true
    settings.backgroundColor = Film.beside
    settings.showsCursor = false
    settings.ignoreShadowsSingleWindow = true
    settings.queueDepth = 6
    return settings
  }
  private func refit() {
    guard let stream else { return }
    let before = size
    let settings = fitted()
    guard size != before else { return }
    Task { try? await stream.updateConfiguration(settings) }
  }

  func stream(_: SCStream, didStopWithError error: Error) {
    queue.async { [self] in
      guard !over else { return }
      close()
      broke()
      send(["event": "over", "window": id], nil)
    }
  }
  func stream(_: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of _: SCStreamOutputType) {
    let all = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]]
    guard !over, let notes = all?.first, notes[.status] as? Int == SCFrameStatus.complete.rawValue, let picture = sample.imageBuffer
    else { return }
    if let content = notes[.contentRect].flatMap({ CGRect(dictionaryRepresentation: $0 as! CFDictionary) }) { fits(content) }
    // At rest the system brings the same picture again and again, and says of each that all of it changed.
    if unchanged > asleep, unchanged % naps != 0 { return unchanged += 1 }
    let changed = last.map { !same($0, picture) } ?? true
    unchanged = changed ? 0 : unchanged + 1
    last = picture
    if changed || unchanged == atRest { owed = true }
    settles()
  }
  private func same(_ one: CVPixelBuffer, _ other: CVPixelBuffer) -> Bool {
    let (row, height) = (CVPixelBufferGetBytesPerRow(one), CVPixelBufferGetHeight(one))
    guard row == CVPixelBufferGetBytesPerRow(other), height == CVPixelBufferGetHeight(other) else { return false }
    for each in [one, other] { CVPixelBufferLockBaseAddress(each, .readOnly) }
    defer { for each in [one, other] { CVPixelBufferUnlockBaseAddress(each, .readOnly) } }
    guard let a = CVPixelBufferGetBaseAddress(one), let b = CVPixelBufferGetBaseAddress(other) else { return false }
    return memcmp(a, b, row * height) == 0
  }
  /// What is drawn no longer fills the picture once the window has another shape.
  private func fits(_ content: CGRect) {
    let (width, height) = (Double(size.width), Double(size.height))
    if content.width * height < content.height * width * 0.98 || content.width * height > content.height * width * 1.02 { refit() }
  }

  private func settles() {
    guard owed, !rests, flying.count < inFlight, let last else { return }
    owed = false
    encode(last)
  }
  private func encode(_ picture: CVPixelBuffer) {
    let (width, height) = (CVPixelBufferGetWidth(picture), CVPixelBufferGetHeight(picture))
    if encoder == nil || encoding != (width, height) { prepare(width, height) }
    guard let encoder else { return }
    made += 1
    let (number, key) = (made, wantsKey)
    wantsKey = false
    flying.insert(number)
    let status = VTCompressionSessionEncodeFrame(
      encoder, imageBuffer: picture, presentationTimeStamp: CMTime(value: CMTimeValue(number), timescale: 60), duration: .invalid,
      frameProperties: key ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary : nil, infoFlagsOut: nil
    ) { [self] status, _, sample in
      guard status == noErr, let sample, let coded = AnnexB(sample) else { return queue.async { self.dropped(number, key) } }
      send(
        [
          "event": "picture", "window": id, "number": number, "codec": coded.codec as Any? ?? NSNull(), "width": width, "height": height,
        ], coded.bytes)
    }
    if status != noErr { dropped(number, key) }
  }
  /// This picture reaches nobody, and one waited for in vain would stop the rest.
  private func dropped(_ number: Int, _ key: Bool) {
    flying.remove(number)
    if key { wantsKey = true }
    owed = true
  }

  private var encoding = (0, 0)
  /// The first picture takes an encoder far longer than any after it: it has one nobody sees while the stream starts.
  private func warms() {
    prepare(size.width, size.height)
    var blank: CVPixelBuffer?
    let backed = [kCVPixelBufferIOSurfacePropertiesKey: [:]] as CFDictionary
    CVPixelBufferCreate(nil, size.width, size.height, kCVPixelFormatType_32BGRA, backed, &blank)
    guard let encoder, let blank else { return }
    VTCompressionSessionEncodeFrame(
      encoder, imageBuffer: blank, presentationTimeStamp: .zero, duration: .invalid, frameProperties: nil, infoFlagsOut: nil
    ) { _, _, _ in }
  }
  private func prepare(_ width: Int, _ height: Int) {
    if let encoder { VTCompressionSessionInvalidate(encoder) }
    (encoder, encoding, wantsKey) = (nil, (width, height), true)
    let lowLatency = [kVTVideoEncoderSpecification_EnableLowLatencyRateControl: true] as CFDictionary
    VTCompressionSessionCreate(
      allocator: nil, width: Int32(width), height: Int32(height), codecType: kCMVideoCodecType_H264, encoderSpecification: lowLatency,
      imageBufferAttributes: nil, compressedDataAllocator: nil, outputCallback: nil, refcon: nil, compressionSessionOut: &encoder)
    guard let encoder else { return }
    let settings: [(CFString, CFTypeRef)] = [
      (kVTCompressionPropertyKey_RealTime, kCFBooleanTrue),
      (kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse),
      (kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_High_AutoLevel),
      (kVTCompressionPropertyKey_MaxKeyFrameInterval, 100_000 as CFNumber),
      (kVTCompressionPropertyKey_ExpectedFrameRate, 60 as CFNumber),
      (kVTCompressionPropertyKey_AverageBitRate, max(4_000_000, Double(width * height * 60) * 0.16) as CFNumber),
      (kVTCompressionPropertyKey_MaxAllowedFrameQP, 34 as CFNumber),
    ]
    for (key, value) in settings { VTSessionSetProperty(encoder, key: key, value: value) }
    VTCompressionSessionPrepareToEncodeFrames(encoder)
  }
}

/// One encoded picture as a decoder that is told nothing else takes it; one that stands on its own names its codec.
private struct AnnexB {
  private static let start: [UInt8] = [0, 0, 0, 1]
  let bytes: Data
  let codec: String?

  init?(_ sample: CMSampleBuffer) {
    guard let block = sample.dataBuffer, let format = sample.formatDescription, let units = try? block.dataBytes() else { return nil }
    let notes = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[CFString: Any]]
    let key = notes?.first?[kCMSampleAttachmentKey_NotSync] as? Bool != true
    var (bytes, codec) = (Data(), String?.none)
    for index in 0..<(key ? 2 : 0) {
      var (set, count) = (UnsafePointer<UInt8>?.none, 0)
      CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
        format, parameterSetIndex: index, parameterSetPointerOut: &set, parameterSetSizeOut: &count, parameterSetCountOut: nil,
        nalUnitHeaderLengthOut: nil)
      guard let set, count > 3 else { return nil }
      if index == 0 { codec = String(format: "avc1.%02X%02X%02X", set[1], set[2], set[3]) }
      bytes.append(contentsOf: Self.start)
      bytes.append(set, count: count)
    }
    var at = 0
    while at + 4 <= units.count {
      let count = units[at..<at + 4].reduce(0) { $0 << 8 | Int($1) }
      bytes.append(contentsOf: Self.start)
      bytes.append(units[at + 4..<min(units.count, at + 4 + count)])
      at += 4 + count
    }
    (self.bytes, self.codec) = (bytes, codec)
  }
}
