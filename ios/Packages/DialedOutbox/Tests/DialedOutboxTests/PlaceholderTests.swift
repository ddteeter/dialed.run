import DialedOutbox
import Testing

struct PlaceholderTests {
  @Test func theModuleNamesItself() {
    #expect(DialedOutbox.module == "DialedOutbox")
  }
}
