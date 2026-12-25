import Closet
import Testing

struct PlaceholderTests {
  @Test func `the module names itself`() {
    #expect(Closet.module == "Closet")
  }
}
