import DialedDomain
import DialedPlatform
import Gates
import Testing

/// A version the server no longer answers.
@MainActor
final class TooOldTests: GatePhone {
  @Test(arguments: [("1.2.1", true), ("1.2.0", false), ("1.1.9", false)])
  func `only an older version than the server names is too old`(
    named: String, isOld: Bool
  ) async throws {
    service.oldest(.success(named))
    service.answer(.leaving)
    let root = try await started()
    #expect(root.screen == (isOld ? .update : .finishFirst(.leaving)))
  }

  @Test func `too old comes before sign-in too`() async {
    service.oldest(.success("2.0.0"))
    let root = root()
    await root.askAgain()
    #expect(root.screen == .update)
  }

  @Test func `with no signal it is still too old, until the server says otherwise`() async throws {
    service.oldest(.success("2.0.0"))
    _ = try await started()
    service.oldest(.failure(CancellationError()))
    service.fail()
    let root = try await started()
    #expect(root.screen == .update)
    service.oldest(.success(nil))
    service.answer(.needsTerms)
    await root.askAgain()
    #expect(root.screen == .finishFirst(.terms))
    service.oldest(.failure(CancellationError()))
    #expect(try await started().screen == .finishFirst(.terms))
  }

  @Test func `a build whose version cannot be read is never too old`() async {
    service.oldest(.success("2.0.0"))
    let root = RootModel(
      sessions: sessions, service: service, memory: memory, runs: runs, version: nil
    ) {}
    await root.askAgain()
    #expect(root.screen == .logIn)
  }

  @Test func `no answer about the version is not a refusal`() async throws {
    service.oldest(.failure(CancellationError()))
    #expect(try await started().screen == .home)
  }
}
