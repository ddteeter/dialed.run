import DialedDomain
import Testing

struct CopyKeyTests {
  @Test func `every key has text`() {
    for key in CopyKey.allCases {
      #expect(!key.text.isEmpty, "\(key.rawValue) has no text")
    }
  }

  @Test func `the placeholder title is the product name`() {
    #expect(CopyKey.placeholderTitle.text == "dialed.run")
    #expect(CopyKey.placeholderTitle.rawValue == "placeholder.title")
  }

  @Test func `screens are named by stable ids`() {
    #expect(ScreenID.allCases.map(\.rawValue) == ["placeholder"])
  }
}
