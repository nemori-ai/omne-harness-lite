import Foundation

/// The questions to one run of an application, one after another and apart from the main thread. An application that
/// hangs keeps its own questions waiting and nobody else's.
final class Lanes: @unchecked Sendable {
  private var lanes: [String: DispatchQueue] = [:]
  private let lock = NSLock()

  func ask<T>(_ run: Run, _ question: @escaping () throws -> T) async throws -> T {
    let lane = lock.withLock {
      let lane = lanes[run.name] ?? DispatchQueue(label: run.name, qos: .userInitiated)
      lanes[run.name] = lane
      return lane
    }
    return try await withCheckedThrowingContinuation { told in
      lane.async { told.resume(with: Result { try answered(by: run, question) }) }
    }
  }
}

/// One that ended does not answer either.
private func answered<T>(by run: Run, _ question: () throws -> T) throws -> T {
  do { return try question() } catch Refused.noAnswer where Run(name: run.name) == nil { throw Refused.gone }
}
