import DialedAPI
import Testing

struct AccountTests {
  @Test func `an account is who it was made as`() {
    let account = Account(id: "1", email: "runner@example.com", isEmailConfirmed: true)
    #expect(account.id == "1")
    #expect(account.email == "runner@example.com")
    #expect(account.isEmailConfirmed)
  }
}
