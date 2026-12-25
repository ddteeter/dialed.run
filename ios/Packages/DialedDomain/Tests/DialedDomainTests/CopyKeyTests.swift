@testable import DialedDomain
import Testing

struct CopyKeyTests {
  /// One line per set of words.
  static let sets: [[CopyKey]] = [
    ActionCopy.allCases.map(CopyKey.action),
    FormCopy.allCases.map(CopyKey.form),
    PhotoCopy.allCases.map(CopyKey.photo),
    ShellCopy.allCases.map(CopyKey.shell)
  ]

  @Test(arguments: sets) func `every key has words`(keys: [CopyKey]) {
    for key in keys {
      #expect(key.text.contains(/\w/))
    }
  }

  @Test func `the placeholder title is the product name`() {
    #expect(CopyKey.shell(.placeholderTitle).text == "dialed.run")
  }

  @Test func `a key that counts something says how many`() {
    #expect(CopyKey.form(.manyFixes).text(3) == "3 fields need a fix.")
  }

  @Test func `screens are named by stable ids`() {
    #expect(ScreenID.allCases.map(\.rawValue) == ["placeholder"])
  }
}
