import Auth
import DialedAPI

extension DialedClient: SignInService {}

extension CompositionRoot {
  func signInModel() -> SignInModel {
    SignInModel(service: services)
  }
}
