import DialedAPI
import Testing

struct PlaceholderTests {
  @Test func theModuleNamesItself() {
    #expect(DialedAPI.module == "DialedAPI")
  }
}
