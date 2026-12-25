public import SwiftUI
import DialedDesignCore
import DialedDomain

/// What a sheet turns into once its form is sent: what happens next, then
/// Done. Its sheet takes the receipt's title at the same time.
public struct SheetReceipt: View {
  private let next: String
  private let done: () -> Void

  public init(_ next: String, done: @escaping () -> Void) {
    self.next = next
    self.done = done
  }

  public var body: some View {
    Text(verbatim: next).lettered(TypeStep.body, .ink)
    SubmitButton(ButtonWords(.action(.done), working: .action(.done)), .ink, isSending: false, action: done)
  }
}
