/// The two roundings a drawn number takes. They are the web's (JavaScript's
/// `Math.round` and `toFixed(1)`), which part from Swift's `rounded()` and
/// `String(format:)` on a half. No other file rounds.
enum Rounding {
  /// The nearest whole number, and a half goes up: 2.5 is 3, −2.5 is −2.
  static func whole(_ value: Double) -> Int {
    let floor = value.rounded(.down)
    return Int(floor) + (value - floor >= 0.5 ? 1 : 0)
  }

  /// "6.2": one decimal of a value that is not negative, and an exact half
  /// goes up. `value * 10` may round onto a half the value is not on, so the
  /// part the product dropped is asked too.
  static func tenth(_ value: Double) -> String {
    let product = value * 10
    let dropped = (-product).addingProduct(value, 10)
    let floor = product.rounded(.down)
    let tenths = Int(floor) + (product - floor - 0.5 >= -dropped ? 1 : 0)
    return "\(tenths / 10).\(tenths % 10)"
  }
}
