#if DEBUG
  import DialedDesignCore
  import DialedDesignSystem
  import DialedDomain
  import SwiftUI

  /// Every kind of sheet, each opened by a button.
  struct SheetSpecimen: View {
    private enum Kind: String, CaseIterable {
      case fitted = "Fitted"
      case resizable = "Resizable"
      case typed = "Typed"
      case waiting = "Waiting"
      case ownButtons = "Own buttons"
      case receipt = "Receipt"
    }

    @State private var open: Kind?
    @State private var isSent = false
    @State private var isPriming = false
    @State private var isConfirming = false
    @State private var isPermanent = false
    @State private var control = ControlModel()

    var body: some View {
      Screen(.placeholder, .tabRoot(Forms("Sheets"))) {
        ForEach(Kind.allCases, id: \.self) { kind in
          Button(kind.rawValue) {
            isSent = false
            open = kind
          }
        }
        Button("Primer") { isPriming = true }
        Button("Confirm") { confirm(isPermanent: false) }
        Button("Permanent") { confirm(isPermanent: true) }
      }
      .confirmSheet(isPresented: $isConfirming, confirmation, control, run: runOrFail)
      .brandSheet(
        isPresented: isOpen, title, size: open == .resizable ? .resizable : .fitted,
        leaving: leaving
      ) {
        if open == .receipt {
          receipt
        } else {
          Text(verbatim: "What the sheet holds.").typeStep(.body)
        }
      }
      .fullScreenCover(isPresented: $isPriming) {
        PermissionPrimer("Your runs, from Apple Health", goOn: { isPriming = false }, reasons: {
          Text(verbatim: "To fill in how far you ran.").typeStep(.body)
        })
      }
    }

    private var confirmation: Confirmation {
      Confirmation(
        "Discard this?", cost: "What it takes away.",
        ButtonWords(.action(.discard), working: .action(.discard)), ifItFails: .form(.nothingSaved),
        isPermanent: isPermanent
      )
    }

    private func confirm(isPermanent: Bool) {
      self.isPermanent = isPermanent
      control = ControlModel()
      isConfirming = true
    }

    /// The first try fails, and the second works.
    private func runOrFail() {
      guard control.begin() else { return }
      if control.failures == 0 {
        control.fail(because: "You are offline.")
      } else {
        control.finish()
        isConfirming = false
      }
    }

    private var isOpen: Binding<Bool> {
      Binding { open != nil } set: {
        if !$0 {
          open = nil
        }
      }
    }

    private var leaving: SheetLeaving {
      switch open {
      case .typed: .asks(.action(.discardQuestion))
      case .waiting: .waits
      case .ownButtons: .ownButtons
      case .fitted, .resizable, .receipt, nil: .free
      }
    }

    private var title: SheetTitle {
      isSent
        ? SheetTitle("Thanks for telling us.", kicker: "Report sent")
        : SheetTitle(open?.rawValue ?? "")
    }

    @ViewBuilder private var receipt: some View {
      if isSent {
        SheetReceipt("We read every report.") { open = nil }
      } else {
        Button("Send") { isSent = true }
      }
    }
  }
#endif
