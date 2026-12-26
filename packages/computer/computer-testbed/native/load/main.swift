// load <pid>...: what each of these programs takes now, as the system counts it for its person: megabytes of memory, and seconds
// of the processor since it began. Null for one that is gone.
import Foundation

private func load(_ pid: pid_t) -> [String: Double]? {
  var usage = rusage_info_v4()
  let answer = withUnsafeMutablePointer(to: &usage) {
    $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(pid, RUSAGE_INFO_V4, $0) }
  }
  guard answer == 0 else { return nil }
  var base = mach_timebase_info_data_t()
  mach_timebase_info(&base)
  let ticks = Double(usage.ri_user_time + usage.ri_system_time)
  return ["memory": Double(usage.ri_phys_footprint) / 1_048_576, "seconds": ticks * Double(base.numer) / Double(base.denom) / 1e9]
}
let all = CommandLine.arguments.dropFirst().map { pid_t($0).flatMap(load) as Any? ?? NSNull() }
print(String(decoding: try! JSONSerialization.data(withJSONObject: Array(all), options: .sortedKeys), as: UTF8.self))
