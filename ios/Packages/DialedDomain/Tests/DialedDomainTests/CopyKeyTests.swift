import DialedDomain
import Testing

struct CopyKeyTests {
  @Test func everyKeyHasText() {
    for key in CopyKey.allCases {
      #expect(!key.text.isEmpty, "\(key.rawValue) has no text")
    }
  }

  @Test func thePlaceholderTitleIsTheProductName() {
    #expect(CopyKey.placeholderTitle.text == "dialed.run")
    #expect(CopyKey.placeholderTitle.rawValue == "placeholder.title")
  }

  @Test func screensAreNamedByStableIds() {
    #expect(ScreenID.allCases.map(\.rawValue) == ["placeholder"])
  }
}
