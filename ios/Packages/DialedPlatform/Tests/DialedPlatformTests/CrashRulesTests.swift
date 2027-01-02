import DialedPlatform
import Testing

struct CrashRulesTests {
  private static let app = "/private/var/containers/Bundle/Application/1F2E/Dialed.app/Dialed"

  @Test func `an ordinary report is sent`() {
    #expect(!CrashRules.isPrivate(
      tags: ["other": "health"], errorTypes: ["NSURLErrorDomain"],
      failingImages: [Self.app, "/System/Library/Frameworks/UIKit.framework/UIKit"]
    ))
  }

  @Test func `reports from marked paths are dropped`() {
    #expect(CrashRules.isPrivate(
      tags: ["private_path": "photos"], errorTypes: [], failingImages: []
    ))
  }

  @Test(arguments: [
    "HealthKit", "Vision", "CoreImage", "Photos", "PhotosUI", "AVFoundation", "AVFCapture"
  ])
  func `failing stacks through private frameworks are dropped`(name: String) {
    #expect(CrashRules.isPrivate(
      tags: [:], errorTypes: [],
      failingImages: [Self.app, "/System/Library/Frameworks/\(name).framework/\(name)"]
    ))
  }

  @Test(arguments: [
    "com.apple.healthkit", "com.apple.Vision", "Vision.VisionError", "PHPhotosErrorDomain",
    "AVFoundationErrorDomain"
  ])
  func `errors from private frameworks are dropped`(domain: String) {
    #expect(CrashRules.isPrivate(
      tags: [:], errorTypes: ["NSURLErrorDomain", domain], failingImages: []
    ))
  }

  @Test(arguments: [(app, "Dialed"), ("Dialed", "Dialed"), ("", ""), ("/", "/")])
  func `binaries keep their name and lose their folder`(path: String, name: String) {
    #expect(CrashRules.imageName(path) == name)
  }

  @Test func `only the listed contexts and keys are kept`() {
    let kept = CrashRules.kept([
      "app": [
        "app_identifier": "a", "app_version": "b", "app_build": "c", "in_foreground": "d",
        "view_names": "x", "device_app_hash": "x", "app_start_time": "x"
      ],
      "device": [
        "family": "a", "model": "b", "arch": "c", "simulator": "d",
        "name": "x", "locale": "x", "free_memory": "x", "boot_time": "x"
      ],
      "os": ["name": "a", "version": "b", "build": "c", "kernel_version": "x"],
      "culture": ["timezone": "x"],
      "user info": ["reason": "x"]
    ])
    let keys = kept.mapValues { $0.keys.sorted() }
    #expect(keys == [
      "app": ["app_build", "app_identifier", "app_version", "in_foreground"],
      "device": ["arch", "family", "model", "simulator"],
      "os": ["build", "name", "version"]
    ])
    #expect(kept["os"]?["version"] as? String == "b")
  }

  @Test func `contexts the report lacks stay missing`() {
    #expect(CrashRules.kept(["os": ["name": "iOS"]]).keys.sorted() == ["os"])
  }

  @Test func `the address is read when it names one`() {
    let dsn = "https://key@o1.ingest.example.invalid/2"
    #expect(CrashRules.dsn(in: ["SentryDSN": dsn]) == dsn)
  }

  @Test(arguments: [
    "https://", "https://https:", "https://o1.example.invalid/2",
    "https://key@o1.example.invalid", "https://key@/2", "http s://"
  ])
  func `an address that names no project is none`(dsn: String) {
    #expect(CrashRules.dsn(in: ["SentryDSN": dsn]) == nil)
  }

  @Test func `no address is none`() {
    #expect(CrashRules.dsn(in: [:]) == nil)
    #expect(CrashRules.dsn(in: ["SentryDSN": 1]) == nil)
  }
}
