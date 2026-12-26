import ExpoModulesCore
import Foundation
import os

/// Reads what decides which model fits this phone. A value the phone will not give is left out.
public class RakazoHardwareInfoModule: Module {
  public func definition() -> ModuleDefinition {
    Name("RakazoHardwareInfo")

    AsyncFunction("read") { () -> [String: Any] in
      let version = ProcessInfo.processInfo.operatingSystemVersion
      var reading: [String: Any] = [
        "platform": "ios",
        "osVersion": "\(version.majorVersion).\(version.minorVersion).\(version.patchVersion)",
        "totalRamBytes": Double(ProcessInfo.processInfo.physicalMemory),
        // The distance to this app's memory limit; 0 on the Simulator.
        "availableBytes": Double(os_proc_available_memory()),
      ]
      #if targetEnvironment(simulator)
        reading["isEmulator"] = true
        reading["machine"] = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"]
      #else
        reading["isEmulator"] = false
        reading["machine"] = Self.machine()
      #endif
      let home = URL(fileURLWithPath: NSHomeDirectory())
      if let free = try? home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        .volumeAvailableCapacityForImportantUsage
      {
        reading["freeStorageBytes"] = Double(free)
      }
      return reading
    }
  }

  /// `hw.machine`, such as "iPhone18,1".
  private static func machine() -> String {
    var info = utsname()
    uname(&info)
    return withUnsafeBytes(of: &info.machine) { buffer in
      String(decoding: buffer.prefix(while: { $0 != 0 }), as: UTF8.self)
    }
  }
}
