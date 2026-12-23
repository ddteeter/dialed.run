// Written by ios/scripts/design-gen. Do not edit.

public extension FontWeight {
  static let regular = FontWeight(value: 400)
  static let semibold = FontWeight(value: 600)
  static let bold = FontWeight(value: 700)
  static let black = FontWeight(value: 400)
}

public extension FontWeight {
  static let contract: [String: FontWeight] = [
    "regular": .regular, "semibold": .semibold, "bold": .bold, "black": .black
  ]
}

public extension FontFamily {
  static let display = FontFamily(
    name: "display",
    regular: FontCut(resting: "ArchivoBlack-Regular", boldText: "ArchivoBlack-Regular"),
    heavier: [:]
  )
  static let text = FontFamily(
    name: "text",
    regular: FontCut(resting: "Archivo-Regular", boldText: "Archivo-SemiBold"),
    heavier: [
      FontWeight(value: 600): FontCut(resting: "Archivo-SemiBold", boldText: "Archivo-Bold"),
      FontWeight(value: 700): FontCut(resting: "Archivo-Bold", boldText: "Archivo-ExtraBold")
    ]
  )
  static let mono = FontFamily(
    name: "mono",
    regular: FontCut(resting: "IBMPlexMono", boldText: "IBMPlexMono-Medm"),
    heavier: [:]
  )

  /// Every one, in the contract's order.
  static let all: [FontFamily] = [
    .display, .text, .mono
  ]
}
