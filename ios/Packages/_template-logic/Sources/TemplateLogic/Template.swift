/// Replace with the package's first rule. Every file here is held to the
/// bar: 100% line and region coverage until swift-mutate gates the stack.
public enum TemplateLogic {
  public static func isEven(_ number: Int) -> Bool {
    number.isMultiple(of: 2)
  }
}
