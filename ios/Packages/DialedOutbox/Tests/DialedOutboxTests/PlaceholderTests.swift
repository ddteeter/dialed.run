import DialedOutbox
import Testing

struct PlaceholderTests {
  @Test func `the module names itself`() {
    #expect(DialedOutbox.module == "DialedOutbox")
  }
}
