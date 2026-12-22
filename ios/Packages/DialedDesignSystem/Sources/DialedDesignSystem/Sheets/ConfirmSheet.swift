public import DialedDesignCore
public import DialedDomain
public import SwiftUI

/// What a confirm asks.
public struct Confirmation: Sendable {
  let question: String
  let cost: String
  let words: ButtonWords
  let ifItFails: CopyKey
  let isPermanent: Bool

  /// `cost` is what doing it takes away. `ifItFails` names what is still true,
  /// such as "Not deleted". `isPermanent` is for what cannot be undone.
  public init(
    _ question: String, cost: String, _ words: ButtonWords, ifItFails: CopyKey,
    isPermanent: Bool
  ) {
    self.question = question
    self.cost = cost
    self.words = words
    self.ifItFails = ifItFails
    self.isPermanent = isPermanent
  }
}

public extension View {
  /// Asks before a piece is retired or something is deleted. The filled button
  /// is the action, or Keep it where the action cannot be undone (iOS-1 item
  /// 7i). Neither is red. A failure stays in the sheet, with its retry.
  func confirmSheet(
    isPresented: Binding<Bool>, _ confirmation: Confirmation, _ model: ControlModel,
    run: @escaping () -> Void
  ) -> some View {
    brandSheet(
      isPresented: isPresented, SheetTitle(confirmation.question),
      leaving: model.isSending ? .waits : .free
    ) {
      ConfirmBody(isPresented: isPresented, confirmation: confirmation, model: model, run: run)
    }
  }

  /// Asks before something is thrown away, in the system's own action sheet
  /// (iOS-1 item 7c). Ask only when there is something to lose.
  func asksToDiscard(
    _ question: CopyKey = .action(.discardQuestion), isPresented: Binding<Bool>,
    discard: @escaping () -> Void
  ) -> some View {
    confirmationDialog(
      question.text, isPresented: isPresented, titleVisibility: .visible
    ) {
      Button(CopyKey.action(.discard).text, role: .destructive, action: discard)
      // Not `.cancel`: beside the button that asked, iOS leaves that one out.
      Button(CopyKey.action(.keepEditing).text) {}
    }
  }
}

private struct ConfirmBody: View {
  @Binding var isPresented: Bool
  let confirmation: Confirmation
  let model: ControlModel
  let run: () -> Void

  var body: some View {
    Text(verbatim: confirmation.cost).lettered(TypeStep.body, Role.quiet)
    ControlAction(model, ifItFails: confirmation.ifItFails, run: run) {
      SubmitButton(
        confirmation.words, confirmation.isPermanent ? .secondary : .ink,
        isSending: model.isSending, action: run
      )
    }
    SubmitButton(
      ButtonWords(.action(.keepIt), working: .action(.keepIt)), confirmation.isPermanent ? .ink : .secondary,
      isSending: false
    ) {
      if !model.isSending {
        isPresented = false
      }
    }
  }
}
