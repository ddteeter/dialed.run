import TemplateLogic
import Testing

struct TemplateTests {
  @Test(arguments: [(0, true), (1, false), (-2, true)])
  func `is even reads the lowest bit`(number: Int, even: Bool) {
    #expect(TemplateLogic.isEven(number) == even)
  }
}
