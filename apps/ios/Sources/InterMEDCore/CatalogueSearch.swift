import Foundation

/// Source identity is literal UTF-8, not Swift String's canonical equivalence.
public struct CatalogueProductIdentity: Hashable, Sendable {
    public let rawValue: String

    public init(_ rawValue: String) { self.rawValue = rawValue }

    public static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.rawValue.utf8.elementsEqual(rhs.rawValue.utf8)
    }

    public func hash(into hasher: inout Hasher) {
        for byte in rawValue.utf8 { hasher.combine(byte) }
    }
}

public enum CatalogueFilterDimension: String, CaseIterable, Equatable, Identifiable, Sendable {
    case activeSubstance, strength, form

    public var id: String { rawValue }
}

public struct CatalogueFilterFacets: Equatable, Sendable {
    public let activeSubstances: [String]
    public let strengths: [String]
    public let forms: [String]
    let normalizedActiveSubstances: [String]
    let normalizedStrengths: [String]
    let normalizedForms: [String]

    public init(activeSubstances: [String] = [], strengths: [String] = [], forms: [String] = []) {
        self.init(activeSubstances: activeSubstances, strengths: strengths, forms: forms,
                  normalizedActiveSubstances: activeSubstances.map(CatalogueSearchIndex.normalize),
                  normalizedStrengths: strengths.map(CatalogueSearchIndex.normalize),
                  normalizedForms: forms.map(CatalogueSearchIndex.normalize))
    }

    private init(activeSubstances: [String], strengths: [String], forms: [String],
                 normalizedActiveSubstances: [String], normalizedStrengths: [String], normalizedForms: [String]) {
        self.activeSubstances = activeSubstances
        self.strengths = strengths
        self.forms = forms
        self.normalizedActiveSubstances = normalizedActiveSubstances
        self.normalizedStrengths = normalizedStrengths
        self.normalizedForms = normalizedForms
    }

    static func prenormalized(activeSubstances: [(value: String, sortKey: String)],
                              strengths: [(value: String, sortKey: String)],
                              forms: [(value: String, sortKey: String)]) -> CatalogueFilterFacets {
        CatalogueFilterFacets(
            activeSubstances: activeSubstances.map { $0.value },
            strengths: strengths.map { $0.value },
            forms: forms.map { $0.value },
            normalizedActiveSubstances: activeSubstances.map { $0.sortKey },
            normalizedStrengths: strengths.map { $0.sortKey },
            normalizedForms: forms.map { $0.sortKey }
        )
    }

    public func values(for dimension: CatalogueFilterDimension) -> [String] {
        switch dimension {
        case .activeSubstance: return activeSubstances
        case .strength: return strengths
        case .form: return forms
        }
    }

    public func values(for dimension: CatalogueFilterDimension, matching query: String) -> [String] {
        let values = values(for: dimension)
        let query = CatalogueSearchIndex.normalize(query)
        guard !query.isEmpty else { return values }
        return zip(values, normalizedValues(for: dimension)).compactMap { value, normalized in
            normalized.range(of: query, options: .literal) == nil ? nil : value
        }
    }

    private func normalizedValues(for dimension: CatalogueFilterDimension) -> [String] {
        switch dimension {
        case .activeSubstance: return normalizedActiveSubstances
        case .strength: return normalizedStrengths
        case .form: return normalizedForms
        }
    }
}

public struct CatalogueSearchFilters: Equatable, Sendable {
    public private(set) var activeSubstance: String?
    public private(set) var strength: String?
    public private(set) var form: String?

    public static func == (lhs: Self, rhs: Self) -> Bool {
        byteEqual(lhs.activeSubstance, rhs.activeSubstance)
            && byteEqual(lhs.strength, rhs.strength)
            && byteEqual(lhs.form, rhs.form)
    }

    public init(activeSubstance: String? = nil, strength: String? = nil, form: String? = nil) {
        self.activeSubstance = Self.usable(activeSubstance)
        self.strength = Self.usable(strength)
        self.form = Self.usable(form)
    }

    public var isEmpty: Bool { activeSubstance == nil && strength == nil && form == nil }
    public var activeCount: Int { [activeSubstance, strength, form].compactMap { $0 }.count }

    public func value(for dimension: CatalogueFilterDimension) -> String? {
        switch dimension {
        case .activeSubstance: return activeSubstance
        case .strength: return strength
        case .form: return form
        }
    }

    public mutating func set(_ value: String?, for dimension: CatalogueFilterDimension) {
        switch dimension {
        case .activeSubstance: activeSubstance = Self.usable(value)
        case .strength: strength = Self.usable(value)
        case .form: form = Self.usable(value)
        }
    }

    public func missingSelections(in facets: CatalogueFilterFacets) -> [CatalogueFilterDimension] {
        CatalogueFilterDimension.allCases.filter { dimension in
            guard let selected = value(for: dimension) else { return false }
            return !facets.values(for: dimension).contains { CatalogueLiteralText.equals($0, selected) }
        }
    }

    private static func byteEqual(_ lhs: String?, _ rhs: String?) -> Bool {
        switch (lhs, rhs) {
        case (nil, nil): return true
        case let (left?, right?): return left.utf8.elementsEqual(right.utf8)
        default: return false
        }
    }

    private static func usable(_ value: String?) -> String? {
        guard let value, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return value
    }
}

enum CatalogueLiteralText {
    static func equals(_ lhs: String, _ rhs: String) -> Bool {
        lhs.utf8.elementsEqual(rhs.utf8)
    }
}

/// Decides only whether a byte-identical strength already appears as a complete
/// terminal strength in the source name. Anything uncertain remains visible separately.
public enum CatalogueStrengthPresentation {
    public static func shouldDisplayStrengthSeparately(sourceName: String, exactStrength: String) -> Bool {
        guard !exactStrength.isEmpty else { return false }
        return !containsByteExactTerminalStrength(sourceName: sourceName, exactStrength: exactStrength)
    }

    private static func containsByteExactTerminalStrength(sourceName: String, exactStrength: String) -> Bool {
        let source = Array(sourceName.utf8)
        let strength = Array(exactStrength.utf8)
        guard hasSimpleIntegerUnitShape(strength), source.count >= strength.count else { return false }
        for start in 0...(source.count - strength.count) {
            let end = start + strength.count
            guard source[start..<end].elementsEqual(strength),
                  hasSafeLeadingBoundary(source, before: start),
                  hasOnlyTerminalPadding(source, from: end),
                  hasNoAmbiguousStrengthContext(source, before: start) else { continue }
            return true
        }
        return false
    }

    private static func hasSafeLeadingBoundary(_ bytes: [UInt8], before index: Int) -> Bool {
        guard index > 0 else { return true }
        let byte = bytes[index - 1]
        return isASCIIWhitespace(byte)
            || byte == UInt8(ascii: "(") || byte == UInt8(ascii: "[") || byte == UInt8(ascii: "{")
    }

    private static func hasSimpleIntegerUnitShape(_ strength: [UInt8]) -> Bool {
        var index = 0
        guard index < strength.count, isASCIIDigit(strength[index]) else { return false }
        while index < strength.count, isASCIIDigit(strength[index]) { index += 1 }
        guard index < strength.count, strength[index] == UInt8(ascii: " ") else { return false }
        index += 1
        guard index < strength.count else { return false }
        while index < strength.count {
            guard isASCIIAlphabetic(strength[index]) else { return false }
            index += 1
        }
        return true
    }

    private static func hasNoAmbiguousStrengthContext(_ bytes: [UInt8], before end: Int) -> Bool {
        for byte in bytes[..<end] {
            if isASCIIDigit(byte) || isCombinationSeparator(byte) { return false }
        }
        return true
    }

    private static func hasOnlyTerminalPadding(_ bytes: [UInt8], from start: Int) -> Bool {
        var index = start
        while index < bytes.count {
            let byte = bytes[index]
            guard isASCIIWhitespace(byte) || isTerminalPunctuation(byte) else { return false }
            index += 1
        }
        return true
    }

    private static func isASCIIWhitespace(_ byte: UInt8) -> Bool {
        byte == UInt8(ascii: "\t") || byte == UInt8(ascii: "\n")
            || byte == UInt8(ascii: "\r") || byte == UInt8(ascii: " ")
    }

    private static func isASCIIDigit(_ byte: UInt8) -> Bool {
        byte >= UInt8(ascii: "0") && byte <= UInt8(ascii: "9")
    }

    private static func isASCIIAlphabetic(_ byte: UInt8) -> Bool {
        (byte >= UInt8(ascii: "A") && byte <= UInt8(ascii: "Z"))
            || (byte >= UInt8(ascii: "a") && byte <= UInt8(ascii: "z"))
    }

    private static func isCombinationSeparator(_ byte: UInt8) -> Bool {
        byte == UInt8(ascii: "+") || byte == UInt8(ascii: "/") || byte == UInt8(ascii: "-")
            || byte == UInt8(ascii: ",") || byte == UInt8(ascii: ";") || byte == UInt8(ascii: ":")
    }

    private static func isTerminalPunctuation(_ byte: UInt8) -> Bool {
        byte == UInt8(ascii: ".") || byte == UInt8(ascii: ")")
            || byte == UInt8(ascii: "]") || byte == UInt8(ascii: "}")
    }
}

/// A display-safe search projection. Never send queries or source records to a server.
public struct CatalogueSearchRecord: Sendable {
    public let productID: String
    public let commercialName: String
    public let searchText: [String]
    public let searchCodes: [String]
    public let substanceText: [String]
    public let activeSubstance: String?
    public let strength: String?
    public let form: String?

    public init(productID: String, commercialName: String, searchText: [String] = [], searchCodes: [String] = [],
                substanceText: [String] = [], activeSubstance: String? = nil,
                strength: String? = nil, form: String? = nil) {
        self.productID = productID
        self.commercialName = commercialName
        self.searchText = searchText
        self.searchCodes = searchCodes
        self.substanceText = substanceText
        self.activeSubstance = activeSubstance
        self.strength = strength
        self.form = form
    }
}

public enum CatalogueMatchRank: Int, Sendable {
    case exact, prefix, partial, unranked
}

public struct CatalogueSearchMatch: Sendable {
    public let productID: String
    public let commercialName: String
    public let rank: CatalogueMatchRank
    public var identity: CatalogueProductIdentity { .init(productID) }
}

public struct CatalogueSearchResults: Sendable {
    public let matches: [CatalogueSearchMatch]
    public let total: Int
    public var truncated: Bool { matches.count < total }
}

public enum CatalogueSearchError: Error, Equatable {
    case invalidIdentity, duplicateIdentity
}

public struct CatalogueSearchIndex: Sendable {
    private enum LexicalToken: Equatable, Sendable {
        case number(String)
        case word(String)
        case slash
        case symbol(String)

        var word: String? {
            if case .word(let value) = self { return value }
            return nil
        }

        var number: String? {
            if case .number(let value) = self { return value }
            return nil
        }

        var continuesStrength: Bool {
            switch self {
            case .number, .slash, .symbol: return true
            case .word: return false
            }
        }

        var residualText: String {
            switch self {
            case .number(let value), .word(let value), .symbol(let value): return value
            case .slash: return "/"
            }
        }
    }

    // Exact search-only lexical names, never ingredient/salt substitution evidence:
    // EMA SMS 100000091596 lists AMOXICILLINUM and AMOXICILINĂ as current human-use names.
    private static let verifiedSubstanceAliases: [String: String] = [
        "amoxicilina": "amoxicillinum",
        "amoxicillinum": "amoxicilina"
    ]
    private static let verifiedSubstanceAliasBits: [String: UInt64] = [
        "amoxicilina": 1,
        "amoxicillinum": 2
    ]

    // Split only explicit '+' combination delimiters on authoritative DCI/substance
    // entries into exact trimmed components. Malformed or non-substance '+' parts
    // fail closed (return 0) and never infer salt or spelling equivalence.
    private static func verifiedSubstanceAliasMask(for substance: String) -> UInt64 {
        let normalized = normalize(substance)
        guard !normalized.isEmpty else { return 0 }
        if let bit = verifiedSubstanceAliasBits[normalized] { return bit }
        guard normalized.contains("+") else { return 0 }
        let parts = normalized.split(separator: "+", omittingEmptySubsequences: false)
        guard parts.count >= 2 else { return 0 }
        var mask: UInt64 = 0
        for part in parts {
            let trimmed = trimASCIISpaces(part)
            guard !trimmed.isEmpty else { return 0 }
            let component = String(trimmed)
            let hasSubstanceWord = lexicalTokens(component).contains { token in
                guard let word = token.word else { return false }
                return !isStrengthUnitWord(word)
            }
            guard hasSubstanceWord else { return 0 }
            if let bit = verifiedSubstanceAliasBits[component] {
                mask |= bit
            }
        }
        return mask
    }

    private static func trimASCIISpaces(_ value: Substring) -> Substring {
        let scalars = value.unicodeScalars
        var start = scalars.startIndex
        var end = scalars.endIndex
        while start < end, scalars[start] == " " { start = scalars.index(after: start) }
        while end > start, scalars[scalars.index(before: end)] == " " { end = scalars.index(before: end) }
        return Substring(scalars[start..<end])
    }

    // Closed abbreviation/full-form groups verified from ANMDMR COMPR. FILM. and CAPS.
    // entries together with the linked official RCP full forms. These are lexical
    // form spellings only; they do not broaden route, release or formulation identity.
    private static let verifiedFormGroups: [[String]] = [
        ["compr", "comprimate"],
        ["film", "filmate"],
        ["caps", "capsule"]
    ]

    private static func verifiedFormGroup(for word: String) -> [String]? {
        verifiedFormGroups.first { $0.contains(word) }
    }

    private static func isVerifiedFormWord(_ word: String) -> Bool {
        verifiedFormGroup(for: word) != nil
    }

    private static let formConnectorWords: Set<String> = [
        "a", "al", "ale", "cu", "de", "din", "in", "la", "pe", "pentru", "prin", "pt", "si", "sau", "sub"
    ]

    // Connector spellings attested inside the public ANMDMR Nomenclator's raw
    // pharmaceutical-form values. They are contextual form tokens only when
    // bounded by recognized form terms; elsewhere they remain ordinary text.
    private static let attestedFormConnectorWords: Set<String> = [
        "cu", "de", "in", "pentru", "prin", "pt", "sau", "si"
    ]

    // Bounded lexical semantics, not a catalogue-dependent vocabulary. Full terms are
    // taken from the ANMDMR-published Romanian EDQM Standard Terms annexes
    // (HCS 13/26.02.2015 and HCS 26/03.07.2015); abbreviations are additionally
    // limited to spellings attested in the public ANMDMR Nomenclator form field.
    // Generic nouns, packaging/device words and test/procedure words are deliberately
    // excluded, so unrelated catalogue descriptions cannot become form constraints.
    private static let pharmaceuticalFormWords: Set<String> = [
        // Dose forms and preparation terms.
        "capsula", "capsule", "comprimat", "comprimate", "filmate", "drajeu", "granule",
        "pulbere", "solutie", "suspensie", "emulsie", "dispersie", "concentrat", "solvent",
        "liofilizat", "crema", "gel", "unguent", "sirop", "spray", "spuma", "sampon",
        "picaturi", "ovule", "pastila", "pastile", "plasture", "implant", "guma", "lichid", "gaz",
        "matrice", "caseta", "creion", "pasta", "banda", "insert", "lant", "ceai",
        // Exact abbreviated spellings attested in ANMDMR raw form values.
        "caps", "compr", "film", "draj", "gran", "pulb", "sol", "susp", "conc", "solv",
        "liof", "pic", "ung", "supoz", "eff", "mast", "disp", "gastrorez", "elib", "prel",
        "modif", "inj", "perf", "vag", "cut", "oft", "naz", "auric", "subling", "parent",
        "dial", "perit", "prep", "inhal", "nebuliz",
        // Routes and administration-site qualifiers.
        "administrare", "orala", "orale", "oral", "injectabila", "injectabil", "perfuzabila",
        "implantabila", "implantabil", "auricular", "auriculare", "auriculara", "nazal", "nazala",
        "nazale", "oftalmic", "oftalmica", "oftalmice", "bucofaringian", "bucofaringiana",
        "bucofaringiene", "bucal", "bucala", "rectala", "cutanat", "cutanata", "sublingual",
        "sublinguala", "gingival", "gingivala", "uretrala", "vaginala", "intrauterina",
        "intravezicala", "intraoculara", "endosinusala", "endosinusale", "transdermica",
        "subcutanata", "intravenoasa", "intramusculara", "intraarteriala", "intraarticulara",
        "intradermica", "intraperitoneala", "intratecala", "epidurala", "dentara", "gastrica",
        "gastrointestinala", "intestinala", "intracardiaca", "intraosoasa", "intrapleurala",
        "intratumorala", "intravitreana", "lezionala", "intralezionala", "subconjunctivala",
        "submucoasa", "retrobulbara", "periarticulara", "perineurala", "periodontala",
        "periosoasa", "peritumorala", "orofaringiana", "faringolaringiana", "faringolaringian",
        "endocervicala", "endotraheopulmonara", "inhalare", "inhalat", "parenterale",
        "extraamniotica", "extracorporala", "intraamniotica", "intrabursala", "intracamerala",
        "intracartilaginoasa", "intracavernoasa", "intracelebrala", "intracervicala",
        "intracisternala", "intracolangiopancreatica", "intracoronariana", "intradiscala",
        "intraepidermica", "intraglandulara", "intralimfatica", "intrapericardica",
        "intraportala", "intraprostatica", "intrasternala", "iontoforeza", "juxtasclerala",
        "nespecifica", "oculara", "posterioara",
        // Release, formulation and preparation qualifiers.
        "eliberare", "prelungita", "modificata", "gastrorezistent", "gastrorezistenta",
        "gastrorezistente", "masticabil", "masticabila", "masticabile", "dispersabil",
        "dispersabile", "orodispersabil", "orodispersabile", "efervescent", "efervescenta",
        "efervescente", "solubil", "solubile", "moale", "moi", "mucoadeziv", "drajefiate",
        "homeopate", "concentrata", "reconstituire", "spalaturi", "irigare", "instilatie",
        "hemodializa", "hemofiltrare", "hemodiafiltrare", "cardioplegie", "gargarisme",
        "nebulizator", "medicamentoasa", "presurizata", "terapeutic", "radiofarmaceutice",
        "radiofarmaceutic", "filmat", "solutii", "supt", "implantare", "infiltratie",
        "intepare", "provocare", "scarificarea"
    ]

    // Ambiguous ordinary words and their connectors are constrained only as part
    // of an exact official phrase.
    private static let pharmaceuticalFormPhrases: [[String]] = [
        ["apa", "de", "gura"],
        ["gaz", "medicinal", "comprimat"],
        ["gaz", "medicinal", "lichefiat"]
    ]

    private static func isPharmaceuticalFormWord(_ word: String) -> Bool {
        isVerifiedFormWord(word) || pharmaceuticalFormWords.contains(word)
    }

    private static func formTokenIndexes(tokens: [LexicalToken])
        -> (constrained: Set<Int>, connectors: Set<Int>) {
        var constrained = Set<Int>()
        for (index, token) in tokens.enumerated() {
            if token.word.map(isPharmaceuticalFormWord) == true { constrained.insert(index) }
        }
        for phrase in pharmaceuticalFormPhrases {
            guard phrase.count <= tokens.count else { continue }
            for start in 0...(tokens.count - phrase.count) {
                let matches = phrase.enumerated().allSatisfy { offset, word in
                    tokens[start + offset].word == word
                }
                guard matches else { continue }
                for offset in 0..<phrase.count {
                    constrained.insert(start + offset)
                }
            }
        }

        func adjacentFormWordIndex(before index: Int) -> Int? {
            var position = index - 1
            while tokens.indices.contains(position) {
                if case .symbol(let value) = tokens[position], value == "." {
                    position -= 1
                    continue
                }
                guard tokens[position].word != nil else { return nil }
                return position
            }
            return nil
        }

        func adjacentFormWordIndex(after index: Int) -> Int? {
            var position = index + 1
            while tokens.indices.contains(position) {
                if case .symbol(let value) = tokens[position], value == "." {
                    position += 1
                    continue
                }
                guard tokens[position].word != nil else { return nil }
                return position
            }
            return nil
        }

        var connectors = Set<Int>()
        for (index, token) in tokens.enumerated() {
            guard let word = token.word, attestedFormConnectorWords.contains(word) else { continue }
            let boundedByFormWords: Bool
            if let before = adjacentFormWordIndex(before: index),
               let after = adjacentFormWordIndex(after: index) {
                boundedByFormWords = constrained.contains(before) && constrained.contains(after)
            } else {
                boundedByFormWords = false
            }
            guard constrained.contains(index) || boundedByFormWords else { continue }
            constrained.insert(index)
            connectors.insert(index)
        }
        return (constrained, connectors)
    }

    private static func isStrengthUnitWord(_ word: String) -> Bool {
        [
            "%", "dl", "g", "gram", "grame", "iu", "kg", "l", "mcg", "meq",
            "mg", "miligram", "miligrame", "ml", "mililitru", "mililitri", "mmol", "mol",
            "mui", "ng", "u", "ui", "unit", "unitate", "unitati", "units",
            "µg", "μg", "microgram", "micrograme", "µl", "μl", "ul", "µmol", "μmol", "umol"
        ].contains(word)
    }

    private struct StructuredMatchContext: Sendable {
        let formConstrainedTokenIndexes: Set<Int>
        let formConnectorTokenIndexes: Set<Int>
        let letterAttachedNumberIndexes: Set<Int>
        let hasRecognizedStrength: Bool
        let unsupportedStrengthNumberIndexes: Set<Int>
    }

    private struct StructuredQuery: Sendable {
        let text: String
        let tokens: [LexicalToken]
        let requiresStrength: Bool
        let letterAttachedNumberIndexes: Set<Int>
        let hasRecognizedStrength: Bool
        let unsupportedStrengthNumberIndexes: Set<Int>
        let formConstrainedTokenIndexes: Set<Int>
        let formConnectorTokenIndexes: Set<Int>
    }

    private struct Entry: Sendable {
        let id: String
        let name: String
        let sortKey: String
        let text: [String]
        let verifiedAliasMask: UInt64
        let codes: [String]
        let activeSubstance: String?
        let strength: String?
        let form: String?

        func matches(_ filters: CatalogueSearchFilters) -> Bool {
            if let expected = filters.activeSubstance,
               activeSubstance.map({ CatalogueLiteralText.equals($0, expected) }) != true { return false }
            if let expected = filters.strength,
               strength.map({ CatalogueLiteralText.equals($0, expected) }) != true { return false }
            if let expected = filters.form,
               form.map({ CatalogueLiteralText.equals($0, expected) }) != true { return false }
            return true
        }

        func matchStructured(tokens: [LexicalToken], requiresStrength: Bool,
                             strengthTokens: [LexicalToken], formTokens: [LexicalToken],
                             context: StructuredMatchContext)
            -> (matched: Bool, strengthRange: Range<Int>?) {
            var strengthRange: Range<Int>?
            if requiresStrength {
                // A typed strength is the complete ordered source token sequence;
                // missing units, denominators, separators or components fail closed.
                if !strengthTokens.isEmpty, strengthTokens.count <= tokens.count {
                    for start in 0...(tokens.count - strengthTokens.count) {
                        let end = start + strengthTokens.count
                        guard tokens[start..<end].elementsEqual(strengthTokens) else { continue }
                        if end < tokens.count {
                            let next = tokens[end]
                            if next.continuesStrength || next.word.map(CatalogueSearchIndex.isStrengthUnitWord) == true {
                                continue
                            }
                        }
                        strengthRange = start..<end
                        break
                    }
                }
                if strengthRange == nil,
                   !unsupportedStrengthNumbersHaveProductNameContext(tokens: tokens, context: context) {
                    return (false, nil)
                }
            }

            for (index, token) in tokens.enumerated() where strengthRange?.contains(index) != true {
                switch token {
                case .slash:
                    return (false, nil)
                case .symbol(let value):
                    if value == ".", index > 0,
                       context.formConstrainedTokenIndexes.contains(index - 1) {
                        continue
                    }
                    guard formTokens.contains(.symbol(value)) || textContains(value) else { return (false, nil) }
                case .number(let value):
                    let numberMatches: Bool
                    if context.letterAttachedNumberIndexes.contains(index) {
                        numberMatches = textContainsNumber(value, includeLetterAttached: true)
                    } else {
                        let before = index > 0 ? tokens[index - 1].word : nil
                        let after = index + 1 < tokens.count ? tokens[index + 1].word : nil
                        numberMatches = nameContainsStandaloneNumber(value, before: before, after: after)
                    }
                    guard numberMatches || formContainsExact(value, in: formTokens) else {
                        return (false, nil)
                    }
                case .word(let value):
                    if context.formConnectorTokenIndexes.contains(index) {
                        guard formConnectorMatches(index, tokens: tokens, formTokens: formTokens,
                                                   context: context) else { return (false, nil) }
                    } else if CatalogueSearchIndex.isVerifiedFormWord(value) {
                        guard formContainsVerifiedGroup(value, in: formTokens) else { return (false, nil) }
                    } else if context.formConstrainedTokenIndexes.contains(index) {
                        guard formContainsExact(value, in: formTokens) else { return (false, nil) }
                    } else {
                        // Unrecognized words never fall back to the form field: unsupported
                        // descriptors fail closed instead of masquerading as verified forms.
                        guard textContains(value) else { return (false, nil) }
                    }
                }
            }
            return (true, strengthRange)
        }

        private func formContainsExact(_ needle: String, in formTokens: [LexicalToken]) -> Bool {
            formTokens.contains { $0.word == needle || $0.number == needle }
        }

        private func formContainsVerifiedGroup(_ needle: String, in formTokens: [LexicalToken]) -> Bool {
            guard let group = CatalogueSearchIndex.verifiedFormGroup(for: needle) else { return false }
            return formTokens.contains { token in
                token.word.map { group.contains($0) } == true
            }
        }

        private func formConnectorMatches(_ connectorIndex: Int, tokens: [LexicalToken],
                                          formTokens: [LexicalToken], context: StructuredMatchContext) -> Bool {
            var phraseIndexes = [connectorIndex]
            var position = connectorIndex - 1
            while tokens.indices.contains(position) {
                if case .symbol(let value) = tokens[position], value == "." {
                    position -= 1
                    continue
                }
                guard context.formConstrainedTokenIndexes.contains(position),
                      tokens[position].word != nil else { break }
                phraseIndexes.insert(position, at: 0)
                position -= 1
            }
            position = connectorIndex + 1
            while tokens.indices.contains(position) {
                if case .symbol(let value) = tokens[position], value == "." {
                    position += 1
                    continue
                }
                guard context.formConstrainedTokenIndexes.contains(position),
                      tokens[position].word != nil else { break }
                phraseIndexes.append(position)
                position += 1
            }
            let phrase = phraseIndexes.compactMap { tokens[$0].word }
            guard phrase.count == phraseIndexes.count,
                  formContainsContiguousPhrase(phrase, in: formTokens) else { return false }
            return true
        }

        private func formContainsContiguousPhrase(_ phrase: [String], in formTokens: [LexicalToken]) -> Bool {
            guard !phrase.isEmpty else { return false }
            var sequences: [[String]] = []
            var current: [String] = []
            func flushCurrent() {
                if !current.isEmpty { sequences.append(current) }
                current = []
            }
            for token in formTokens {
                switch token {
                case .word(let value), .number(let value):
                    current.append(value)
                case .symbol(let value) where value == ".":
                    continue
                default:
                    flushCurrent()
                }
            }
            flushCurrent()

            func equivalent(_ queryWord: String, _ sourceWord: String) -> Bool {
                if queryWord == sourceWord { return true }
                guard let group = CatalogueSearchIndex.verifiedFormGroup(for: queryWord) else { return false }
                return group.contains(sourceWord)
            }

            return sequences.contains { sequence in
                guard sequence.count >= phrase.count else { return false }
                for start in 0...(sequence.count - phrase.count) {
                    let matches = phrase.enumerated().allSatisfy { offset, word in
                        equivalent(word, sequence[start + offset])
                    }
                    if matches { return true }
                }
                return false
            }
        }

        private func textContainsNumber(_ needle: String, includeLetterAttached: Bool) -> Bool {
            text.contains { term in
                let analysis = CatalogueSearchIndex.lexicalTokenAnalysis(term)
                return analysis.tokens.enumerated().contains { index, token in
                    token.number == needle
                        && (includeLetterAttached || !analysis.letterAttachedNumberIndexes.contains(index))
                }
            }
        }

        private func unsupportedStrengthNumbersHaveProductNameContext(tokens: [LexicalToken],
                                                                       context: StructuredMatchContext) -> Bool {
            guard !context.hasRecognizedStrength, !context.unsupportedStrengthNumberIndexes.isEmpty else { return false }
            return context.unsupportedStrengthNumberIndexes.allSatisfy { index in
                guard let value = tokens[index].number else { return false }
                let before = index > 0 ? tokens[index - 1].word : nil
                let after = index + 1 < tokens.count ? tokens[index + 1].word : nil
                return nameContainsStandaloneNumber(value, before: before, after: after,
                                                    strictBeforeWhenPresent: true,
                                                    includeLetterAttached: context.letterAttachedNumberIndexes.contains(index))
            }
        }

        private func nameContainsStandaloneNumber(_ needle: String, before: String?, after: String?,
                                                  strictBeforeWhenPresent: Bool = false,
                                                  includeLetterAttached: Bool = false) -> Bool {
            let analysis = CatalogueSearchIndex.lexicalTokenAnalysis(sortKey)
            return analysis.tokens.enumerated().contains { position, token in
                guard token.number == needle,
                      includeLetterAttached || !analysis.letterAttachedNumberIndexes.contains(position) else { return false }

                func neighborMatches(_ neighborPosition: Int, _ expected: String?) -> Bool {
                    guard let expected,
                          analysis.tokens.indices.contains(neighborPosition),
                          let actual = analysis.tokens[neighborPosition].word else { return false }
                    return actual.range(of: expected, options: .literal) != nil
                }

                if strictBeforeWhenPresent, before != nil {
                    guard neighborMatches(position - 1, before) else { return false }
                    return after == nil || neighborMatches(position + 1, after)
                }
                return neighborMatches(position - 1, before) || neighborMatches(position + 1, after)
            }
        }

        private func textContains(_ needle: String) -> Bool {
            guard !needle.isEmpty else { return false }
            if let needleBit = CatalogueSearchIndex.verifiedSubstanceAliasBits[needle] {
                guard verifiedAliasMask & needleBit != 0 else {
                    guard let counterpart = CatalogueSearchIndex.verifiedSubstanceAliases[needle],
                          let counterpartBit = CatalogueSearchIndex.verifiedSubstanceAliasBits[counterpart]
                    else { return false }
                    return verifiedAliasMask & counterpartBit != 0
                }
                return true
            }
            return text.contains(where: { $0.range(of: needle, options: .literal) != nil })
        }

        func rank(for query: String) -> CatalogueMatchRank? {
            var rank: CatalogueMatchRank?
            for term in text {
                guard let match = term.range(of: query, options: .literal) else { continue }
                if term.utf16.elementsEqual(query.utf16) { return .exact }
                if match.lowerBound == term.startIndex { rank = .prefix }
                else if rank == nil { rank = .partial }
            }
            for code in codes where code.utf16.starts(with: query.utf16) {
                if code.utf16.elementsEqual(query.utf16) { return .exact }
                rank = .prefix
            }
            if rank == nil,
               let needleBit = CatalogueSearchIndex.verifiedSubstanceAliasBits[query],
               let counterpart = CatalogueSearchIndex.verifiedSubstanceAliases[query],
               let counterpartBit = CatalogueSearchIndex.verifiedSubstanceAliasBits[counterpart],
               verifiedAliasMask & (needleBit | counterpartBit) != 0 {
                return .partial
            }
            return rank
        }
    }

    private struct LiteralKey: Hashable {
        let bytes: [UInt8]

        init(_ value: String) { bytes = Array(value.utf8) }
    }

    public let filterFacets: CatalogueFilterFacets
    private let entries: [Entry]
    private let strengthTokensByEntry: [[LexicalToken]]
    private let formTokensByEntry: [[LexicalToken]]

    private static func lexicalTokenAnalysis(_ normalized: String)
        -> (tokens: [LexicalToken], letterAttachedNumberIndexes: Set<Int>) {
        let scalars = Array(normalized.unicodeScalars)
        var tokens: [LexicalToken] = []
        var letterAttachedNumberIndexes = Set<Int>()
        var index = 0

        func isDigit(_ scalar: Unicode.Scalar) -> Bool {
            (48...57).contains(scalar.value)
        }

        func isLetter(_ scalar: Unicode.Scalar) -> Bool {
            CharacterSet.letters.contains(scalar)
        }

        func isWordScalar(_ scalar: Unicode.Scalar) -> Bool {
            CharacterSet.letters.contains(scalar) || scalar.value == 0x00b5 || scalar.value == 0x03bc || scalar == "%"
        }

        while index < scalars.count {
            let scalar = scalars[index]
            if isDigit(scalar) {
                let start = index
                var end = index + 1
                while end < scalars.count, isDigit(scalars[end]) { end += 1 }
                if end + 1 < scalars.count, [",", "."].contains(scalars[end]), isDigit(scalars[end + 1]) {
                    end += 1
                    while end < scalars.count, isDigit(scalars[end]) { end += 1 }
                }
                if (start > 0 && isLetter(scalars[start - 1])) || (end < scalars.count && isLetter(scalars[end])) {
                    letterAttachedNumberIndexes.insert(tokens.count)
                }
                tokens.append(.number(String(String.UnicodeScalarView(scalars[start..<end]))))
                index = end
            } else if isWordScalar(scalar) {
                var end = index + 1
                while end < scalars.count, isWordScalar(scalars[end]) { end += 1 }
                tokens.append(.word(String(String.UnicodeScalarView(scalars[index..<end]))))
                index = end
            } else if scalar == " " {
                index += 1
            } else if scalar == "/" {
                tokens.append(.slash)
                index += 1
            } else {
                tokens.append(.symbol(String(scalar)))
                index += 1
            }
        }
        return (tokens, letterAttachedNumberIndexes)
    }

    private static func lexicalTokens(_ normalized: String) -> [LexicalToken] {
        lexicalTokenAnalysis(normalized).tokens
    }

    public init(_ records: [CatalogueSearchRecord]) throws {
        filterFacets = CatalogueFilterFacets.prenormalized(
            activeSubstances: Self.sortedUniqueFacetEntries(records.compactMap(\.activeSubstance)),
            strengths: Self.sortedUniqueFacetEntries(records.compactMap(\.strength)),
            forms: Self.sortedUniqueFacetEntries(records.compactMap(\.form))
        )
        var ids = Set<CatalogueProductIdentity>()
        var lexicalProfiles: [String: [LexicalToken]] = [:]
        func lexicalProfile(for normalized: String) -> [LexicalToken] {
            if let cached = lexicalProfiles[normalized] { return cached }
            let tokens = Self.lexicalTokens(normalized)
            lexicalProfiles[normalized] = tokens
            return tokens
        }
        let entriesInput = try records.map { record in
            guard !record.productID.isEmpty, !Self.normalize(record.commercialName).isEmpty else {
                throw CatalogueSearchError.invalidIdentity
            }
            guard ids.insert(.init(record.productID)).inserted else { throw CatalogueSearchError.duplicateIdentity }
            let strength = Self.usableFacetValue(record.strength)
            let form = Self.usableFacetValue(record.form)
            let strengthTokens = strength.map { lexicalProfile(for: Self.normalize($0)) } ?? []
            let formTokens = form.map { lexicalProfile(for: Self.normalize($0)) } ?? []
            let text = Self.uniqueTerms([record.commercialName] + record.searchText)
            var verifiedAliasMask: UInt64 = 0
            for substance in record.substanceText {
                verifiedAliasMask |= Self.verifiedSubstanceAliasMask(for: substance)
            }
            if let activeSubstance = record.activeSubstance {
                verifiedAliasMask |= Self.verifiedSubstanceAliasMask(for: activeSubstance)
            }
            let entry = Entry(
                id: record.productID,
                name: record.commercialName,
                sortKey: Self.normalize(record.commercialName),
                text: text,
                verifiedAliasMask: verifiedAliasMask,
                codes: Self.uniqueTerms(record.searchCodes),
                activeSubstance: Self.usableFacetValue(record.activeSubstance),
                strength: strength,
                form: form
            )
            return (entry: entry, strengthTokens: strengthTokens, formTokens: formTokens)
        }
        // Match the web client's JavaScript lexicographic UTF-16 ordering.
        let sortedEntries = entriesInput.sorted {
            if !$0.entry.sortKey.utf16.elementsEqual($1.entry.sortKey.utf16) {
                return $0.entry.sortKey.utf16.lexicographicallyPrecedes($1.entry.sortKey.utf16)
            }
            return $0.entry.id.utf16.lexicographicallyPrecedes($1.entry.id.utf16)
        }
        entries = sortedEntries.map(\.entry)
        strengthTokensByEntry = sortedEntries.map(\.strengthTokens)
        formTokensByEntry = sortedEntries.map(\.formTokens)
    }

    private static func makeStructuredQuery(for query: String) -> StructuredQuery {
        let lexicalAnalysis = Self.lexicalTokenAnalysis(query)
        let structuredTokens = lexicalAnalysis.tokens
        let letterAttachedNumberIndexes = lexicalAnalysis.letterAttachedNumberIndexes
        var hasRecognizedStrength = false
        var unsupportedStrengthNumberIndexes = Set<Int>()
        for index in structuredTokens.indices {
            guard structuredTokens[index].number != nil,
                  index + 1 < structuredTokens.count,
                  let nextWord = structuredTokens[index + 1].word else { continue }
            if Self.isStrengthUnitWord(nextWord) {
                hasRecognizedStrength = true
            } else if !Self.isPharmaceuticalFormWord(nextWord), !Self.formConnectorWords.contains(nextWord) {
                unsupportedStrengthNumberIndexes.insert(index)
            }
        }
        let requiresStrength = hasRecognizedStrength || !unsupportedStrengthNumberIndexes.isEmpty
        let formTokenIndexes = Self.formTokenIndexes(tokens: structuredTokens)
        return StructuredQuery(text: query, tokens: structuredTokens,
                               requiresStrength: requiresStrength,
                               letterAttachedNumberIndexes: letterAttachedNumberIndexes,
                               hasRecognizedStrength: hasRecognizedStrength,
                               unsupportedStrengthNumberIndexes: unsupportedStrengthNumberIndexes,
                               formConstrainedTokenIndexes: formTokenIndexes.constrained,
                               formConnectorTokenIndexes: formTokenIndexes.connectors)
    }

    private func matchesStructuredEntry(at index: Int, structuredQuery: StructuredQuery,
                                        matchContext: StructuredMatchContext) -> Bool {
        let entry = entries[index]
        let structured = entry.matchStructured(tokens: structuredQuery.tokens,
                                               requiresStrength: structuredQuery.requiresStrength,
                                               strengthTokens: strengthTokensByEntry[index],
                                               formTokens: formTokensByEntry[index],
                                               context: matchContext)
        if structured.matched { return true }
        guard !structuredQuery.requiresStrength, structuredQuery.formConstrainedTokenIndexes.isEmpty else { return false }
        return entry.rank(for: structuredQuery.text) != nil
    }

    /// All entries matching the same query/filter rules as search, without the visible-result cap.
    private func matchingEntryIndexes(query rawQuery: String, filters: CatalogueSearchFilters) -> [Int] {
        let query = Self.normalize(rawQuery)
        guard !query.isEmpty || !filters.isEmpty else {
            return entries.indices.filter { entries[$0].matches(filters) }
        }
        let structuredQuery = Self.makeStructuredQuery(for: query)
        let usesStructuredQuery = query.split(separator: " ").count > 1
        let matchContext = StructuredMatchContext(
            formConstrainedTokenIndexes: structuredQuery.formConstrainedTokenIndexes,
            formConnectorTokenIndexes: structuredQuery.formConnectorTokenIndexes,
            letterAttachedNumberIndexes: structuredQuery.letterAttachedNumberIndexes,
            hasRecognizedStrength: structuredQuery.hasRecognizedStrength,
            unsupportedStrengthNumberIndexes: structuredQuery.unsupportedStrengthNumberIndexes
        )

        if !usesStructuredQuery {
            var legacyIndexes: [Int] = []
            legacyIndexes.reserveCapacity(entries.count)
            for (index, entry) in entries.enumerated() {
                if index.isMultiple(of: 64), Task.isCancelled { return [] }
                guard entry.matches(filters) else { continue }
                if query.isEmpty || entry.rank(for: query) != nil { legacyIndexes.append(index) }
            }
            if !legacyIndexes.isEmpty || !structuredQuery.requiresStrength { return legacyIndexes }
        }

        var matches: [Int] = []
        for (index, entry) in entries.enumerated() {
            if index.isMultiple(of: 64), Task.isCancelled { return [] }
            guard entry.matches(filters) else { continue }
            if matchesStructuredEntry(at: index, structuredQuery: structuredQuery, matchContext: matchContext) {
                matches.append(index)
            }
        }
        return matches
    }

    /// Exact facet values available in the full match set for the current query and other dimensions.
    public func availableFilterValues(for dimension: CatalogueFilterDimension, query: String,
                                      filters: CatalogueSearchFilters) -> [String] {
        var scopedFilters = filters
        scopedFilters.set(nil, for: dimension)
        let values = matchingEntryIndexes(query: query, filters: scopedFilters).compactMap { index -> String? in
            switch dimension {
            case .activeSubstance: return entries[index].activeSubstance
            case .strength: return entries[index].strength
            case .form: return entries[index].form
            }
        }
        return Self.sortedUniqueFacetEntries(values).map(\.value)
    }

    /// Keep a bounded visible list while counting every matching candidate.
    public func search(_ query: String, filters: CatalogueSearchFilters = CatalogueSearchFilters(),
                       limit: Int = 50) -> CatalogueSearchResults {
        let query = Self.normalize(query)
        guard !query.isEmpty || !filters.isEmpty else { return CatalogueSearchResults(matches: [], total: 0) }
        let limit = min(50, max(0, limit))
        let structuredQuery = Self.makeStructuredQuery(for: query)
        guard query.split(separator: " ").count > 1 else {
            // Exact codes and established single-term text hits keep priority;
            // otherwise a compact numeric+unit query is an exact strength query.
            let legacy = searchSingleTerm(query, filters: filters, limit: limit)
            guard legacy.total == 0, structuredQuery.requiresStrength else { return legacy }
            return searchStructured(structuredQuery, filters: filters, limit: limit)
        }
        return searchStructured(structuredQuery, filters: filters, limit: limit)
    }

    private func searchSingleTerm(_ query: String, filters: CatalogueSearchFilters,
                                  limit: Int) -> CatalogueSearchResults {
        var buckets: [[CatalogueSearchMatch]] = [[], [], []]
        var unrankedMatches: [CatalogueSearchMatch] = []
        var total = 0
        for (index, entry) in entries.enumerated() {
            if index.isMultiple(of: 64), Task.isCancelled {
                return CatalogueSearchResults(matches: [], total: 0)
            }
            guard entry.matches(filters) else { continue }
            if query.isEmpty {
                total += 1
                if unrankedMatches.count < limit {
                    unrankedMatches.append(.init(productID: entry.id, commercialName: entry.name, rank: .unranked))
                }
                continue
            }
            guard let rank = entry.rank(for: query) else { continue }
            total += 1
            if buckets[rank.rawValue].count < limit {
                buckets[rank.rawValue].append(.init(productID: entry.id, commercialName: entry.name, rank: rank))
            }
        }
        if query.isEmpty {
            return CatalogueSearchResults(matches: unrankedMatches, total: total)
        }
        return CatalogueSearchResults(matches: Array(buckets.joined().prefix(limit)), total: total)
    }

    private func searchStructured(_ structuredQuery: StructuredQuery,
                                  filters: CatalogueSearchFilters, limit: Int) -> CatalogueSearchResults {
        let query = structuredQuery.text
        let tokens = structuredQuery.tokens
        let requiresStrength = structuredQuery.requiresStrength
        let matchContext = StructuredMatchContext(
            formConstrainedTokenIndexes: structuredQuery.formConstrainedTokenIndexes,
            formConnectorTokenIndexes: structuredQuery.formConnectorTokenIndexes,
            letterAttachedNumberIndexes: structuredQuery.letterAttachedNumberIndexes,
            hasRecognizedStrength: structuredQuery.hasRecognizedStrength,
            unsupportedStrengthNumberIndexes: structuredQuery.unsupportedStrengthNumberIndexes
        )
        var buckets: [[CatalogueSearchMatch]] = [[], [], []]
        var total = 0
        let hasFormConstraint = !structuredQuery.formConstrainedTokenIndexes.isEmpty
        var cachedRange: Range<Int>?
        var cachedRangeResidual = ""
        var cachedRangeNameResidual = ""
        var noStrengthResidual: String?
        for (index, entry) in entries.enumerated() {
            if index.isMultiple(of: 64), Task.isCancelled {
                return CatalogueSearchResults(matches: [], total: 0)
            }
            guard entry.matches(filters) else { continue }
            var matched = false
            var rank: CatalogueMatchRank?
            let structured = entry.matchStructured(tokens: tokens, requiresStrength: requiresStrength,
                                                   strengthTokens: strengthTokensByEntry[index],
                                                   formTokens: formTokensByEntry[index],
                                                   context: matchContext)
            if structured.matched {
                matched = true
                // After exact rows fill the visible cap, later entries cannot affect ordering.
                if buckets[CatalogueMatchRank.exact.rawValue].count < limit {
                    let residual: String
                    if let strengthRange = structured.strengthRange {
                        if cachedRange != strengthRange {
                            cachedRange = strengthRange
                            cachedRangeResidual = Self.residualQuery(tokens: tokens, strengthRange: strengthRange,
                                                                     formConstrainedTokenIndexes: structuredQuery.formConstrainedTokenIndexes,
                                                                     includeStrength: false)
                            cachedRangeNameResidual = Self.residualQuery(tokens: tokens, strengthRange: strengthRange,
                                                                         formConstrainedTokenIndexes: structuredQuery.formConstrainedTokenIndexes,
                                                                         includeStrength: true)
                        }
                        residual = cachedRangeResidual
                    } else if hasFormConstraint {
                        if noStrengthResidual == nil {
                            noStrengthResidual = Self.residualQuery(tokens: tokens, strengthRange: nil,
                                                                    formConstrainedTokenIndexes: structuredQuery.formConstrainedTokenIndexes,
                                                                    includeStrength: false)
                        }
                        residual = noStrengthResidual ?? ""
                    } else {
                        residual = query
                    }
                    var bestRank = residual.isEmpty ? .partial : entry.rank(for: residual) ?? .partial
                    if structured.strengthRange != nil {
                        let nameResidual = cachedRangeNameResidual
                        if nameResidual != residual,
                           let nameRank = entry.rank(for: nameResidual),
                           nameRank.rawValue < bestRank.rawValue {
                            bestRank = nameRank
                        }
                    }
                    rank = bestRank
                }
            } else if !requiresStrength, !hasFormConstraint {
                rank = entry.rank(for: query)
                matched = rank != nil
            }
            guard matched else { continue }
            total += 1
            if let rank, buckets[rank.rawValue].count < limit {
                buckets[rank.rawValue].append(.init(productID: entry.id, commercialName: entry.name, rank: rank))
            }
        }
        return CatalogueSearchResults(matches: Array(buckets.joined().prefix(limit)), total: total)
    }

    private static func residualQuery(tokens: [LexicalToken], strengthRange: Range<Int>?,
                                      formConstrainedTokenIndexes: Set<Int>, includeStrength: Bool) -> String {
        var residual: [String] = []
        for (index, token) in tokens.enumerated() {
            if !includeStrength, strengthRange?.contains(index) == true { continue }
            if formConstrainedTokenIndexes.contains(index) { continue }
            if case .symbol(let value) = token,
               value == ".", index > 0,
               formConstrainedTokenIndexes.contains(index - 1) {
                continue
            }
            residual.append(token.residualText)
        }
        return residual.joined(separator: " ")
    }

    /// Same Romanian folding as the web contract. Never use as display text.
    public static func normalize(_ value: String) -> String {
        let scalars = value.decomposedStringWithCanonicalMapping.unicodeScalars
        let folded = String(String.UnicodeScalarView(scalars.filter { !(0x0300...0x036f).contains($0.value) }))
        return folded.lowercased().unicodeScalars
            .split(whereSeparator: { scalar in
                switch scalar.value {
                case 0x0009...0x000d, 0x0020, 0x00a0, 0x1680, 0x2000...0x200a,
                    0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff: true
                default: false
                }
            })
            .map { String(String.UnicodeScalarView($0)) }
            .joined(separator: " ")
    }

    private static func sortedUniqueFacetEntries(_ values: [String]) -> [(value: String, sortKey: String)] {
        var seen = Set<LiteralKey>()
        let unique = values.compactMap(usableFacetValue).filter { seen.insert(LiteralKey($0)).inserted }
        return unique.map { (value: $0, sortKey: normalize($0)) }.sorted {
            if !$0.sortKey.utf16.elementsEqual($1.sortKey.utf16) {
                return $0.sortKey.utf16.lexicographicallyPrecedes($1.sortKey.utf16)
            }
            return $0.value.utf16.lexicographicallyPrecedes($1.value.utf16)
        }
    }

    private static func usableFacetValue(_ value: String?) -> String? {
        guard let value, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return value
    }

    private static func uniqueTerms(_ values: [String]) -> [String] {
        var seen = Set<String>()
        return values.map(normalize).filter { !$0.isEmpty && seen.insert($0).inserted }
    }
}

public enum CatalogueRowReferences {
    public struct Row: Sendable {
        public let productID: String
        public let visibleText: [String]
        public let sourceReference: String?

        public init(productID: String, visibleText: [String], sourceReference: String?) {
            self.productID = productID
            self.visibleText = visibleText
            self.sourceReference = sourceReference
        }
    }

    public struct Label: Equatable, Sendable {
        public let source: String?
        public let exact: String?
    }

    public static func labels(_ rows: [Row]) -> [Label] {
        struct VisibleKey: Hashable {
            let text: [String]
            let source: String?
        }
        let visibleCounts = Dictionary(grouping: rows, by: \.visibleText).mapValues(\.count)
        let keys = rows.map { row in
            let reference = row.sourceReference.flatMap {
                $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0
            }
            return VisibleKey(text: row.visibleText,
                              source: visibleCounts[row.visibleText, default: 0] > 1 ? reference : nil)
        }
        let referenceCounts = Dictionary(grouping: keys, by: { $0 }).mapValues(\.count)
        return zip(rows, keys).map { row, key in
            guard visibleCounts[key.text, default: 0] > 1 else { return Label(source: nil, exact: nil) }
            let needsExact = key.source == nil || referenceCounts[key, default: 0] > 1
            return Label(source: key.source, exact: needsExact ? readableID(row.productID) : nil)
        }
    }

    private static func readableID(_ id: String) -> String {
        id.unicodeScalars.map { scalar in
            switch scalar.value {
            case 0x20...0x7e where scalar.value != 0x5c: return String(scalar)
            case 0x5c: return "\\\\"
            default: return "\\u{" + String(scalar.value, radix: 16, uppercase: true) + "}"
            }
        }.joined()
    }
}
