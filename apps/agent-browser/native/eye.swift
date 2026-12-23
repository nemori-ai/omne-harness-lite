import AppKit
import VideoToolbox
import WebKit

/// The picture of one page while somebody watches it: taken again and again, encoded once for all who watch.
///
/// A picture like the one before is not encoded, and a page at rest is looked at seldom. Every picture sent is
/// accounted for by its own number: the encoder drops some, and one waited for in vain would stop the rest.
@MainActor final class Eye {
  private static let inFlight = 3
  private static let atRest = 7
  private static let quick = 1.0 / 60
  private static let slow = 0.125
  private static let alert = 0.4

  private let web: WKWebView
  private let target: String
  private let pictures: Pictures
  /// How many pixels wide the pictures are at most.
  var width: Double { didSet { nudge() } }
  private var encoder: VTCompressionSession?
  private var pool: CVPixelBufferPool?
  private var size = (width: 0, height: 0)
  private var last: CVPixelBuffer?
  /// Of the last picture. The count goes on where the one before stopped: taking a picture is told by its number.
  private(set) var number: Int
  private var flying: Set<Int> = []
  private var wantsKey = true
  private var unchanged = 0
  private var alertUntil = 0.0
  private var open = true
  private var rest: (id: Int, wake: CheckedContinuation<Void, Never>)?
  private var rests = 0

  init(_ web: WKWebView, target: String, width: Double, pictures: Pictures, after number: Int) {
    self.web = web
    self.target = target
    self.width = width
    self.pictures = pictures
    self.number = number
    Task { await self.watch() }
  }

  func close() {
    open = false
    dismiss()
    wake()
  }

  /// Whoever watches starts anew: the next picture stands on its own.
  func refresh() {
    wantsKey = true
    flying = []
    unchanged = 0
    nudge()
  }

  /// The page was touched and may answer late, so it is looked at now and closely for a while.
  func nudge() {
    alertUntil = CACurrentMediaTime() + Self.alert
    wake()
  }

  func seen(_ number: Int) {
    let full = flying.count >= Self.inFlight
    flying = flying.filter { $0 > number }
    if full { wake() }
  }

  private func wake() {
    let waiting = rest
    rest = nil
    waiting?.wake.resume()
  }

  private func pause(_ seconds: Double) async {
    rests += 1
    let id = rests
    let timer = Task { [weak self] in
      try? await Task.sleep(for: .seconds(seconds))
      if self?.rest?.id == id { self?.wake() }
    }
    await withCheckedContinuation { rest = (id, $0) }
    timer.cancel()
  }

  private func watch() async {
    var next = CACurrentMediaTime()
    while open {
      if flying.count >= Self.inFlight {
        await pause(0.25)
        continue
      }
      await look()
      let still = unchanged >= Self.atRest && CACurrentMediaTime() >= alertUntil
      let now = CACurrentMediaTime()
      next = still ? now + Self.slow : max(next + Self.quick, now)
      if next - now > 0.001 { await pause(next - now) }
    }
  }

  private func look() async {
    let configuration = WKSnapshotConfiguration()
    configuration.afterScreenUpdates = false
    configuration.snapshotWidth = NSNumber(value: min(width / Tab.fineness, web.bounds.width).rounded())
    guard
      let image = try? await web.takeSnapshot(configuration: configuration), open,
      let drawn = image.cgImage(forProposedRect: nil, context: nil, hints: nil)
    else { return }
    let fits = (width: drawn.width & ~1, height: drawn.height & ~1)
    if size != fits { resize(fits) }
    guard let picture = copy(drawn) else { return }
    if let last, !wantsKey, same(last, picture) {
      unchanged += 1
      // What motion left coarse is sent once more, fine.
      if unchanged != Self.atRest { return }
    } else {
      unchanged = 0
    }
    last = picture
    encode(picture)
  }

  private func copy(_ drawn: CGImage) -> CVPixelBuffer? {
    guard let pool else { return nil }
    var made: CVPixelBuffer?
    CVPixelBufferPoolCreatePixelBuffer(nil, pool, &made)
    guard let made else { return nil }
    CVPixelBufferLockBaseAddress(made, [])
    defer { CVPixelBufferUnlockBaseAddress(made, []) }
    let context = CGContext(
      data: CVPixelBufferGetBaseAddress(made), width: size.width, height: size.height,
      bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(made),
      space: drawn.colorSpace.flatMap { $0.model == .rgb ? $0 : nil } ?? CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    guard let context else { return nil }
    context.interpolationQuality = .none
    context.setBlendMode(.copy)
    context.draw(drawn, in: CGRect(x: 0, y: 0, width: drawn.width, height: drawn.height))
    return made
  }

  private func same(_ one: CVPixelBuffer, _ other: CVPixelBuffer) -> Bool {
    for each in [one, other] { CVPixelBufferLockBaseAddress(each, .readOnly) }
    defer { for each in [one, other] { CVPixelBufferUnlockBaseAddress(each, .readOnly) } }
    guard let a = CVPixelBufferGetBaseAddress(one), let b = CVPixelBufferGetBaseAddress(other) else {
      return false
    }
    return memcmp(a, b, CVPixelBufferGetBytesPerRow(one) * CVPixelBufferGetHeight(one)) == 0
  }

  private func encode(_ picture: CVPixelBuffer) {
    guard let encoder else { return }
    number += 1
    let number = number
    let key = wantsKey
    let size = size
    let (target, pictures) = (target, pictures)
    wantsKey = false
    flying.insert(number)
    let status = VTCompressionSessionEncodeFrame(
      encoder, imageBuffer: picture,
      presentationTimeStamp: CMTime(value: CMTimeValue(number), timescale: 60), duration: .invalid,
      frameProperties: key ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary : nil,
      infoFlagsOut: nil
    ) { status, _, sample in
      guard status == noErr, let sample, let stream = AnnexB(sample) else {
        DispatchQueue.main.async { MainActor.assumeIsolated { self.dropped(number, key) } }
        return
      }
      pictures.send(
        [
          "target": target, "number": number, "codec": stream.codec ?? NSNull(),
          "width": size.width, "height": size.height,
        ], stream.bytes)
    }
    if status != noErr { dropped(number, key) }
  }

  /// This picture reaches nobody, so the next look counts as a change.
  private func dropped(_ number: Int, _ key: Bool) {
    flying.remove(number)
    last = nil
    if key { wantsKey = true }
    wake()
  }

  private func dismiss() {
    if let encoder { VTCompressionSessionInvalidate(encoder) }
    encoder = nil
    pool = nil
    last = nil
  }

  private func resize(_ fits: (width: Int, height: Int)) {
    dismiss()
    size = fits
    wantsKey = true
    CVPixelBufferPoolCreate(
      nil, nil,
      [
        kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey: fits.width, kCVPixelBufferHeightKey: fits.height,
        kCVPixelBufferIOSurfacePropertiesKey: [:],
      ] as CFDictionary, &pool)
    let lowLatency = [kVTVideoEncoderSpecification_EnableLowLatencyRateControl: true] as CFDictionary
    VTCompressionSessionCreate(
      allocator: nil, width: Int32(fits.width), height: Int32(fits.height),
      codecType: kCMVideoCodecType_H264, encoderSpecification: lowLatency, imageBufferAttributes: nil,
      compressedDataAllocator: nil, outputCallback: nil, refcon: nil, compressionSessionOut: &encoder)
    guard let encoder else { return }
    let bitsPerPixel = 0.16
    let rate = max(4_000_000, Double(fits.width * fits.height * 60) * bitsPerPixel)
    let settings: [(CFString, CFTypeRef)] = [
      (kVTCompressionPropertyKey_RealTime, kCFBooleanTrue),
      (kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse),
      (kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_High_AutoLevel),
      (kVTCompressionPropertyKey_MaxKeyFrameInterval, 100_000 as CFNumber),
      (kVTCompressionPropertyKey_ExpectedFrameRate, 60 as CFNumber),
      (kVTCompressionPropertyKey_AverageBitRate, rate as CFNumber),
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
    guard let block = sample.dataBuffer, let format = sample.formatDescription else { return nil }
    let notes =
      CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[CFString: Any]]
    let key = notes?.first?[kCMSampleAttachmentKey_NotSync] as? Bool != true
    var bytes = Data()
    var codec: String?
    for index in 0..<(key ? 2 : 0) {
      var set: UnsafePointer<UInt8>?
      var count = 0
      CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
        format, parameterSetIndex: index, parameterSetPointerOut: &set, parameterSetSizeOut: &count,
        parameterSetCountOut: nil, nalUnitHeaderLengthOut: nil)
      guard let set, count > 3 else { return nil }
      if index == 0 { codec = String(format: "avc1.%02X%02X%02X", set[1], set[2], set[3]) }
      bytes.append(contentsOf: Self.start)
      bytes.append(set, count: count)
    }
    guard let units = try? block.dataBytes() else { return nil }
    var at = 0
    while at + 4 <= units.count {
      let count = units[at..<at + 4].reduce(0) { $0 << 8 | Int($1) }
      bytes.append(contentsOf: Self.start)
      bytes.append(units[at + 4..<min(units.count, at + 4 + count)])
      at += 4 + count
    }
    self.bytes = bytes
    self.codec = codec
  }
}
