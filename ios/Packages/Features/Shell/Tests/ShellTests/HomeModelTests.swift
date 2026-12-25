import DialedDesignCore
import DialedDomain
import Shell
import Testing

@MainActor
struct HomeModelTests {
  /// What the model asked of the app, in order.
  @MainActor
  final class Asked {
    var calls: [String] = []
    var failure: (any Error)?
    /// Runs while the sign-out is on its way.
    var meanwhile: @MainActor () async -> Void = {}
  }

  private let asked = Asked()
  private let model: HomeModel

  init() {
    let asked = asked
    model = HomeModel { asked.calls.append("refresh") } signOut: {
      asked.calls.append("sign out")
      await asked.meanwhile()
      if let failure = asked.failure {
        throw failure
      }
    }
  }

  @Test func `it starts on the closet with no page open`() {
    #expect(model.tab == .closet)
    #expect(model.page == nil)
  }

  @Test func `logging a run opens the website's page and keeps the tab`() {
    model.tab = .you
    model.logRun()
    #expect(model.page == .logRun)
    #expect(model.tab == .you)
  }

  @Test(arguments: zip(
    WebsiteRow.allCases, [WebPage.runs, .profile, .settings, .rules, .privacy]
  )) func `each row opens its own page`(row: WebsiteRow, page: WebPage) {
    model.open(row)
    #expect(model.page == page)
  }

  @Test(arguments: zip(UnbuiltTab.allCases, [WebPage.feed, .call]))
  func `a tab with no screen opens the website's`(tab: UnbuiltTab, page: WebPage) {
    model.open(tab)
    #expect(model.page == page)
  }

  @Test func `a page that closed has the account asked about again`() async {
    await model.pageClosed()
    #expect(asked.calls == ["refresh"])
  }

  @Test func `signing out only signs out`() async {
    await model.signOut()
    #expect(asked.calls == ["sign out"])
    #expect(!model.signingOut.isSending)
    #expect(model.signingOut.failure == nil)
  }

  @Test func `a second press while it signs out does nothing`() async {
    asked.meanwhile = { [model] in
      #expect(model.signingOut.isSending)
      await model.signOut()
    }
    await model.signOut()
    #expect(asked.calls == ["sign out"])
  }

  @Test func `a sign-out that fails says so and can be pressed again`() async {
    asked.failure = CancellationError()
    await model.signOut()
    #expect(model.signingOut.failure?.cause == "Our end failed. Try again in a moment.")
    #expect(model.signingOut.failure?.canRetry == true)
    asked.failure = nil
    await model.signOut()
    #expect(model.signingOut.failure == nil)
    #expect(asked.calls == ["sign out", "sign out"])
  }

  @Test func `the rows are the board's, in its order`() {
    #expect(WebsiteRow.allCases.map { "\($0.name.text): \($0.what.text)" } == [
      "Your runs: Every run you've logged",
      "Your profile: What other runners see",
      "Settings: Account, units, city, privacy, notifications",
      "Terms: The rules for using dialed.run",
      "Privacy policy: What we keep, and who sees it"
    ])
    #expect(WebsiteRow.allCases.map(\.id) == WebsiteRow.allCases)
  }

  @Test func `a tab with no screen has its own name`() {
    #expect(UnbuiltTab.allCases.map(\.name.text) == ["Feed", "Call"])
  }
}
