import DialedAPI
import Testing

struct PlaceholderTests {
  @Test func `the module names itself`() {
    #expect(DialedAPI.module == "DialedAPI")
  }
}
