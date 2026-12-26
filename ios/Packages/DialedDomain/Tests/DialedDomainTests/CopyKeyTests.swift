@testable import DialedDomain
import Testing

struct CopyKeyTests {
  /// One line per set of words.
  static let sets: [[CopyKey]] = [
    ActionCopy.allCases.map(CopyKey.action),
    AuthCopy.allCases.map(CopyKey.auth),
    ClosetCopy.allCases.map(CopyKey.closet),
    FormCopy.allCases.map(CopyKey.form),
    GarmentCopy.allCases.map(CopyKey.garment),
    GateCopy.allCases.map(CopyKey.gate),
    PhotoCopy.allCases.map(CopyKey.photo),
    RunsCopy.allCases.map(CopyKey.runs),
    ShellCopy.allCases.map(CopyKey.shell),
    WebCopy.allCases.map(CopyKey.web),
    YouCopy.allCases.map(CopyKey.you)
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
    #expect(ScreenID.allCases.map(\.rawValue) == [
      "placeholder", "update", "logIn", "finishFirst", "closet", "feed", "call", "you"
    ])
  }

  @Test func `one piece is not counted as pieces`() {
    #expect(CopyKey.pieces(1) == "1 piece")
    #expect(CopyKey.pieces(47) == "47 pieces")
  }
}
