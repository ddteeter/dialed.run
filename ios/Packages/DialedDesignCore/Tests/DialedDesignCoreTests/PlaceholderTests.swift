import DialedDesignCore
import Testing

struct PlaceholderTests {
  @Test func `the module names itself`() {
    #expect(DialedDesignCore.module == "DialedDesignCore")
  }
}
