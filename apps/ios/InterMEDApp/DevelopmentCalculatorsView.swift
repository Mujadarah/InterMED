#if DEBUG
import InterMEDCore
import SwiftUI

@MainActor
struct DevelopmentCalculatorsView: View {
    private typealias Engine = CalculatorDevelopmentCore
    @State private var draft = Draft()
    @State private var result: Engine.Result?
    @State private var confirmations: Set<Engine.Confirmation> = []
    @State private var validationMessage: String?
    @FocusState private var focusedField: Field?

    private enum Field: Hashable {
        case age, weight, height, creatinine
    }

    private struct Draft: Equatable {
        var formula = Engine.Formula.bmi
        var age = ""
        var weight = ""
        var height = ""
        var creatinine = ""
        var weightUnit = "kg"
        var heightUnit = "cm"
        var creatinineUnit = "mg/dL"
        var sex = ""
        var weightType = ""
    }

    var body: some View {
        Form {
            Section {
                Label("Versiune de dezvoltare. Nu pentru uz clinic.", systemImage: "exclamationmark.triangle")
                Text("Folosește doar exemple fictive. Datele introduse nu sunt salvate sau trimise.")
                    .foregroundStyle(.secondary)
            }
            Section("Formulă și date") {
                Picker("Formulă", selection: $draft.formula) {
                    ForEach(Engine.Formula.allCases, id: \.self) { formula in
                        Text(formulaTitle(formula))
                            .accessibilityIdentifier("calculator-formula-" + formula.rawValue)
                            .tag(formula)
                    }
                }
                .pickerStyle(.navigationLink)
                .accessibilityIdentifier("calculator-formula-picker")
                numberField("Vârsta (ani)", text: $draft.age, field: .age).accessibilityIdentifier("calculator-input-age")
                if draft.formula != .egfr {
                    numberField("Greutate", text: $draft.weight, field: .weight).accessibilityIdentifier("calculator-input-weight")
                    unitPicker("Unitatea greutății", options: ["kg", "lb"], selection: $draft.weightUnit)
                }
                if draft.formula == .bmi || draft.formula == .bsa {
                    numberField("Înălțime", text: $draft.height, field: .height).accessibilityIdentifier("calculator-input-height")
                    unitPicker("Unitatea înălțimii", options: ["cm", "m", "in"], selection: $draft.heightUnit)
                } else {
                    numberField("Creatinină serică", text: $draft.creatinine, field: .creatinine).accessibilityIdentifier("calculator-input-creatinine")
                    unitPicker("Unitatea creatininei", options: ["mg/dL", "µmol/L"], selection: $draft.creatinineUnit)
                    Picker("Coeficientul folosit de formulă", selection: $draft.sex) {
                        Text("Alege").tag("")
                        Text("Feminin").accessibilityIdentifier("calculator-coefficient-female").tag("female")
                        Text("Masculin").accessibilityIdentifier("calculator-coefficient-male").tag("male")
                    }
                    .pickerStyle(.navigationLink)
                    .accessibilityIdentifier("calculator-coefficient-picker")
                }
                if draft.formula == .clearance {
                    Picker("Tipul greutății introduse", selection: $draft.weightType) {
                        Text("Alege").tag("")
                        Text("Actuală").accessibilityIdentifier("calculator-weight-actual").tag("actual")
                        Text("Ideală").tag("ideal")
                        Text("Ajustată").tag("adjusted")
                    }
                    .pickerStyle(.navigationLink)
                    .accessibilityIdentifier("calculator-weight-convention-picker")
                }
                Button("Calculează") { calculate() }
                    .accessibilityIdentifier("calculator-submit")
            }
            resultSection
            Section("Limitări") {
                Text(limitations)
                Text(verbatim: draft.formula.version)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .navigationTitle("Calculatoare de test")
        .scrollDismissesKeyboard(.interactively)
        .onChange(of: draft.formula) { _, selected in
            draft = Draft(formula: selected)
        }
        .onChange(of: draft) { _, _ in
            confirmations.removeAll()
            result = nil
            validationMessage = nil
        }
        .privacySensitive()
    }

    @ViewBuilder private var resultSection: some View {
        if let message = validationMessage {
            Section("Date de verificat") {
                Text(verbatim: message).accessibilityIdentifier("calculator-validation")
            }
        }
        if let result {
            Section("Rezultat demonstrativ") {
                switch result {
                case .outOfPopulation:
                    Text("Acest calculator este limitat la adulți de cel puțin 18 ani.")
                case .confirmationRequired(let checks):
                    ForEach(checks, id: \.self) { item in Text(confirmationLabel(item)) }
                    Button("Confirm valorile introduse") {
                        confirmations = Set(checks)
                        calculate()
                    }
                case .value(let output):
                    Text("\(output.display.formatted(.number.precision(.fractionLength(output.precision)))) \(output.unit)")
                        .font(.title2.monospacedDigit())
                        .accessibilityIdentifier("calculator-result-value")
                    if let classification = output.classification {
                        Text(classificationLabel(classification))
                    }
                    if output.displayWouldCrossClassification {
                        Text("Categoria este stabilită din valoarea nerotunjită.")
                    }
                }
            }
        }
    }

    private func numberField(_ title: LocalizedStringKey, text: Binding<String>, field: Field) -> some View {
        TextField(title, text: text)
            .keyboardType(.decimalPad)
            .focused($focusedField, equals: field)
    }

    private func unitPicker(_ title: LocalizedStringKey, options: [String], selection: Binding<String>) -> some View {
        Picker(title, selection: selection) {
            ForEach(options, id: \.self) { Text(verbatim: $0).tag($0) }
        }
    }

    private func formulaTitle(_ formula: Engine.Formula) -> LocalizedStringKey {
        switch formula {
        case .bmi: "Indice de masă corporală"
        case .bsa: "Suprafață corporală, Mosteller"
        case .egfr: "eGFR, CKD-EPI 2021"
        case .clearance: "Clearance Cockcroft–Gault"
        }
    }

    private var limitations: LocalizedStringKey {
        switch draft.formula {
        case .bmi: "Estimare de screening la adulți, nu diagnostic. Interpretarea poate fi afectată de sarcină, edeme și masa musculară."
        case .bsa: "Estimare Mosteller la adulți. Nu înlocuiește alte formule și nu este folosită aici pentru dozare."
        case .egfr: "Estimare indexată pentru funcție renală stabilă. Nu pentru leziune renală acută, dializă, sarcină, diagnostic sau dozare."
        case .clearance: "Estimare neindexată, diferită de eGFR. Nu alege tipul greutății pentru tine. Nu este destinată dozării."
        }
    }

    private func confirmationLabel(_ item: Engine.Confirmation) -> LocalizedStringKey {
        switch item {
        case .weight: "Verifică greutatea introdusă."
        case .height: "Verifică înălțimea introdusă."
        case .age: "Verifică vârsta introdusă."
        case .impliedBMI: "Verifică din nou combinația dintre greutate și înălțime."
        }
    }

    private func classificationLabel(_ code: String) -> LocalizedStringKey {
        switch code {
        case "who-international-adult-underweight": "Subponderal"
        case "who-international-adult-normal": "Interval normal"
        case "who-international-adult-pre-obese": "Supraponderal"
        case "who-international-adult-obese-class-i": "Obezitate, clasa I"
        case "who-international-adult-obese-class-ii": "Obezitate, clasa II"
        case "who-international-adult-obese-class-iii": "Obezitate, clasa III"
        default: "Categorie indisponibilă"
        }
    }

    private func calculate() {
        focusedField = nil
        result = nil
        validationMessage = nil
        do {
            var inputs: [String: Engine.Input] = ["age": try quantity(draft.age, "years", field: "vârsta")]
            if draft.formula != .egfr { inputs["weight"] = try quantity(draft.weight, draft.weightUnit, field: "greutatea") }
            if draft.formula == .bmi || draft.formula == .bsa {
                inputs["height"] = try quantity(draft.height, draft.heightUnit, field: "înălțimea")
            } else {
                inputs["creatinine"] = try quantity(draft.creatinine, draft.creatinineUnit, field: "creatinina")
                inputs["sex"] = .category(draft.sex)
            }
            if draft.formula == .clearance { inputs["weightConvention"] = .category(draft.weightType) }
            result = try Engine.calculate(draft.formula, version: draft.formula.version, inputs: inputs, confirmations: confirmations)
        } catch InputIssue.number(let field, let issue) {
            switch issue {
            case .missing: validationMessage = "Completează \(field)."
            case .ambiguousComma:
                validationMessage = "Verifică \(field). Pentru trei zecimale, folosește un punct, fără separatori de mii."
            case .mixedSeparators:
                validationMessage = "Verifică \(field). Nu combina punctul și virgula în același număr."
            default: validationMessage = "Verifică \(field). Introdu un număr valid, fără separatori de mii."
            }
        } catch {
            validationMessage = "Verifică valorile, unitățile și opțiunile necesare formulei."
        }
    }

    private enum InputIssue: Error { case number(String, Engine.NumberEntry) }

    private func quantity(_ raw: String, _ unit: String, field: String) throws -> Engine.Input {
        let parsed = Engine.parseNumberEntry(raw)
        guard case .value(let value) = parsed else { throw InputIssue.number(field, parsed) }
        return .quantity(value, unit)
    }
}
#endif
