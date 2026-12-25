import Gates
import Testing

struct PlaceholderTests {
  @Test func `the module names itself`() {
    #expect(Gates.module == "Gates")
  }
}
