import DialedDomain
import Testing

/// When the app says it must be updated (D-255).
struct AppVersionTests {
  @Test(arguments: [
    ("1.2.3", "1.2.4", true), ("1.2.3", "1.2.3", false), ("1.2.3", "1.2", false),
    ("1.9", "1.10", true), ("2", "1.9.9", false), ("1", "1.0.1", true)
  ])
  func `an app below the lowest version served is too old`(app: String, minimum: String, isOld: Bool) throws {
    #expect(try #require(AppVersion(app)).isTooOld(minimum: minimum) == isOld)
  }

  @Test(arguments: [nil, "", "next", "2.x", "2.-1", "2..1", "2.0.0.0"])
  func `a server that names no version it can read asks for nothing`(minimum: String?) throws {
    #expect(try !#require(AppVersion("1.0")).isTooOld(minimum: minimum))
  }
}
