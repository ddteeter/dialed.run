import Foundation

/// What a crash or error report may hold (D-256, D-261). The adapter reads a
/// report into these values and writes the answers back; it decides nothing.
public enum CrashRules {
  /// The frameworks that handle a runner's Health data and photos.
  private static let privateFrameworks: Set<String> = [
    "HealthKit", "Vision", "CoreImage", "Photos", "PhotosUI", "AVFoundation", "AVFCapture"
  ]

  private static let privateDomains: Set<String> = [
    "com.apple.healthkit", "com.apple.Vision", "Vision.VisionError", "PHPhotosErrorDomain",
    "AVFoundationErrorDomain"
  ]

  /// Each kept context, with the keys kept in it.
  private static let contexts: [String: Set<String>] = [
    "app": ["app_identifier", "app_version", "app_build", "in_foreground"],
    "device": ["family", "model", "arch", "simulator"],
    "os": ["name", "version", "build"]
  ]

  /// Where reports go, from an Info.plist, or nil when it names no project:
  /// a DSN has its key before the `@` and its project in the path.
  public static func dsn(in info: [String: Any]) -> String? {
    guard let dsn = info["SentryDSN"] as? String, let url = URL(string: dsn),
          url.user() != nil, url.host()?.isEmpty == false, url.pathComponents.count == 2
    else { return nil }
    return dsn
  }

  /// Whether nothing of this report is sent.
  /// - Parameters:
  ///   - tags: the report's tags.
  ///   - errorTypes: each error's type, which is its domain when it has one.
  ///   - failingImages: the binaries on the failing stacks, by path. Not
  ///     every thread's: these frameworks keep idle ones in every report.
  public static func isPrivate(
    tags: [String: String], errorTypes: [String], failingImages: [String]
  ) -> Bool {
    tags[PrivateMarks.tag] != nil
      || !privateDomains.isDisjoint(with: errorTypes)
      || !privateFrameworks.isDisjoint(with: failingImages.map(imageName))
  }

  /// A binary's name without its folder, which for the app names the install.
  public static func imageName(_ path: String) -> String {
    path.split(separator: "/").last.map(String.init) ?? path
  }

  /// The contexts a report keeps, with only the listed keys in each.
  public static func kept(_ all: [String: [String: Any]]) -> [String: [String: Any]] {
    contexts.reduce(into: [:]) { kept, context in
      let values = all[context.key]?.filter { context.value.contains($0.key) }
      kept[context.key] = values
    }
  }
}
