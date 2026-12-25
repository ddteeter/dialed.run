/// The kinds of piece there are, as the website names them.
public enum GarmentCopy: String, CaseIterable, Sendable {
  case top = "Top"
  case bottom = "Bottom"
  case headwear = "Headwear"
  case neckwear = "Neckwear"
  case gloves = "Gloves"
  case socks = "Socks"
  case shoes = "Shoes"
  case accessory = "Accessory"
  case singlet = "Singlet"
  case tee = "Tee"
  case longSleeve = "L/S crew"
  case halfZip = "Half-zip"
  case jacket = "Jacket"
  case vest = "Vest"
  case sportsBra = "Sports bra"
  case shorts = "Shorts"
  case halfTights = "Half tights"
  case tights = "Tights"
  case cap = "Cap"
  case beanie = "Beanie"
  case headband = "Headband"
  case neckGaiter = "Neck gaiter"
  case sunglasses = "Sunglasses"
  case armSleeves = "Arm sleeves"

  /// By the name the API gives each type.
  static let types: [String: GarmentCopy] = [
    "singlet": .singlet,
    "tee": .tee,
    "longSleeve": .longSleeve,
    "halfZip": .halfZip,
    "jacket": .jacket,
    "vest": .vest,
    "sportsBra": .sportsBra,
    "shorts": .shorts,
    "halfTights": .halfTights,
    "tights": .tights,
    "cap": .cap,
    "beanie": .beanie,
    "headband": .headband,
    "neckGaiter": .neckGaiter,
    "gloves": .gloves,
    "socks": .socks,
    "shoes": .shoes,
    "sunglasses": .sunglasses,
    "armSleeves": .armSleeves
  ]

  static let categories: [String: GarmentCopy] = [
    "top": .top,
    "bottom": .bottom,
    "headwear": .headwear,
    "neckwear": .neckwear,
    "gloves": .gloves,
    "socks": .socks,
    "shoes": .shoes,
    "accessory": .accessory
  ]
}

public extension CopyKey {
  static func garment(_ words: GarmentCopy) -> CopyKey {
    CopyKey(words.rawValue)
  }

  /// Nothing for a type this build does not know.
  static func garmentType(_ name: String) -> CopyKey? {
    GarmentCopy.types[name].map(garment)
  }

  static func garmentCategory(_ name: String) -> CopyKey? {
    GarmentCopy.categories[name].map(garment)
  }
}
