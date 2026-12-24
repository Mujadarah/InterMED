import Foundation

public enum OfficialCatalogueSearch {
    public static let anmdmrNomenclatorURL = "https://nomenclator.anm.ro/medicamente"

    public static func anmdmrCIMSearchURL(cim rawValue: String?) -> URL? {
        guard let rawValue,
              hasConservativeNavigationShape(rawValue),
              var components = URLComponents(string: anmdmrNomenclatorURL)
        else { return nil }
        components.queryItems = [URLQueryItem(name: "cim", value: rawValue)]
        guard let url = components.url,
              components.scheme == "https",
              components.host == "nomenclator.anm.ro",
              components.path == "/medicamente",
              components.user == nil,
              components.password == nil,
              components.queryItems?.count == 1,
              components.queryItems?.first?.name == "cim",
              components.queryItems?.first?.value == rawValue,
              url.absoluteString == anmdmrNomenclatorURL + "?cim=" + rawValue,
              let roundTrip = URLComponents(url: url, resolvingAgainstBaseURL: false),
              roundTrip.scheme == "https",
              roundTrip.host == "nomenclator.anm.ro",
              roundTrip.path == "/medicamente",
              roundTrip.user == nil,
              roundTrip.password == nil,
              roundTrip.queryItems?.count == 1,
              roundTrip.queryItems?.first?.name == "cim",
              roundTrip.queryItems?.first?.value == rawValue
        else { return nil }
        return url
    }

    // Public examples verified so far are uppercase ASCII and at least nine characters.
    // Unsupported shapes use the manual official form instead of broadening or changing the raw CIM.
    private static func hasConservativeNavigationShape(_ value: String) -> Bool {
        guard value.count >= 9,
              let first = value.unicodeScalars.first,
              isUppercaseASCIILetter(first),
              !value.hasSuffix("-"),
              !value.contains("--")
        else { return false }
        return value.unicodeScalars.allSatisfy { scalar in
            isUppercaseASCIILetter(scalar) || isASCIIDigit(scalar) || scalar.value == 45
        }
    }

    private static func isUppercaseASCIILetter(_ scalar: Unicode.Scalar) -> Bool {
        (65...90).contains(scalar.value)
    }

    private static func isASCIIDigit(_ scalar: Unicode.Scalar) -> Bool {
        (48...57).contains(scalar.value)
    }
}
