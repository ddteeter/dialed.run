import DialedDomain
import Testing

struct AppTabTests {
  @Test func `the bar has the website's four places, in its order`() {
    #expect(AppTab.allCases.map(\.name.text) == ["Feed", "Closet", "Call", "You"])
  }

  @Test func `the button beside the bar is named for what it does`() {
    #expect(CopyKey.action(.logARun).text == "Log a run")
  }
}
