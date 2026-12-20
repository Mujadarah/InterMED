#if os(macOS) || os(Linux)
import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif
import XCTest

final class XcodeSchemeTests: XCTestCase {
    func testInterMEDArchivesWithRelease() throws {
        try assertArchiveConfiguration("Release", in: scheme(named: "InterMED"))
    }

    func testInterMEDBetaArchivesOnlyTheAppWithBeta() throws {
        let beta = try scheme(named: "InterMED Beta")
        try assertArchiveConfiguration("Beta", in: beta)

        let entries = try beta.nodes(forXPath: "/Scheme/BuildAction/BuildActionEntries/BuildActionEntry")
        XCTAssertEqual(entries.count, 1)
        let entry = try XCTUnwrap(entries.first as? XMLElement)
        XCTAssertEqual(entry.attribute(forName: "buildForArchiving")?.stringValue, "YES")
        let buildables = entry.elements(forName: "BuildableReference")
        XCTAssertEqual(buildables.count, 1)
        let app = try XCTUnwrap(buildables.first)
        XCTAssertEqual(app.attribute(forName: "BlueprintIdentifier")?.stringValue, "A10000000000000000000005")
        XCTAssertEqual(app.attribute(forName: "BuildableName")?.stringValue, "InterMED.app")
        XCTAssertEqual(app.attribute(forName: "ReferencedContainer")?.stringValue, "container:InterMED.xcodeproj")
        XCTAssertTrue(try beta.nodes(forXPath: "/Scheme/TestAction/Testables/TestableReference").isEmpty)
    }

    private func scheme(named name: String) throws -> XMLDocument {
        let projectRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let path = projectRoot.appendingPathComponent("InterMED.xcodeproj/xcshareddata/xcschemes/\(name).xcscheme")
        return try XMLDocument(contentsOf: path, options: [])
    }

    private func assertArchiveConfiguration(_ expected: String, in scheme: XMLDocument,
                                            file: StaticString = #filePath, line: UInt = #line) throws {
        let configurations = try scheme.nodes(forXPath: "/Scheme/ArchiveAction/@buildConfiguration")
        XCTAssertEqual(configurations.compactMap(\.stringValue), [expected], file: file, line: line)
    }
}
#endif
