import Auth
import Testing

struct PlaceholderTests {
  @Test func `the module names itself`() {
    #expect(Auth.module == "Auth")
  }
}
