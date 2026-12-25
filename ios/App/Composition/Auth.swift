import Auth

extension CompositionRoot {
  func signInModel() -> SignInModel {
    SignInModel(service: services)
  }
}
