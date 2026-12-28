#if canImport(Darwin)
import Darwin
#endif
import Foundation
import XCTest
@testable import InterMEDCore

final class CataloguePresentationBenchmarkTests: XCTestCase {
    func testMeasureCompletePresentationSearchAtFullCatalogueScale() throws {
        guard ProcessInfo.processInfo.environment["INTERMED_MEASURE_CATALOGUE"] == "1" else {
            throw XCTSkip("Opt-in release-mode presentation-search benchmark")
        }
        let count = 32_873
        func makeIndex() throws -> CatalogueSearchIndex {
            let records = (0..<count).map { index in
                CatalogueSearchRecord(productID: String(format: "fict-%05d", index),
                                      commercialName: String(format: "Fictiv %05d", index),
                                      searchText: ["Amoxicilină"],
                                      activeSubstance: "Amoxicilină",
                                      strength: "500 mg", form: "comprimate")
            }
            return try CatalogueSearchIndex(records.reversed())
        }

        let emptyResident = Self.residentBytes()
        let index = try makeIndex()
        let indexedResident = Self.residentBytes()
        let clock = ContinuousClock()
        func measure(_ query: String) -> [Double] {
            var samples: [Double] = []
            for _ in 0..<9 {
                let started = clock.now
                let result = index.search(query)
                let duration = started.duration(to: clock.now).components
                samples.append(Double(duration.seconds) + Double(duration.attoseconds) / 1e18)
                XCTAssertEqual(result.total, count)
                XCTAssertEqual(result.matches.count, 50)
            }
            return samples
        }
        let controlSamples = measure("amoxicilina")
        let structuredSamples = measure("amoxicilina 500mg comprimate")
        let structuredQuery = "amoxicilina 500mg comprimate"
        var facetSamples: [Double] = []
        for _ in 0..<9 {
            let started = clock.now
            let values = index.availableFilterValues(for: .strength, query: structuredQuery, filters: CatalogueSearchFilters())
            let duration = started.duration(to: clock.now).components
            facetSamples.append(Double(duration.seconds) + Double(duration.attoseconds) / 1e18)
            XCTAssertEqual(values, ["500 mg"])
        }
        let queriedResident = Self.residentBytes()
        func summary(_ samples: [Double]) -> String {
            let formatted = samples.map { String(format: "%.4f", $0) }.joined(separator: ", ")
            let median = String(format: "%.4f", samples.sorted()[samples.count / 2])
            return "samples_s=[\(formatted)] median_s=\(median)"
        }
        print("PRESENTATION_SEARCH_CONTROL products=\(count) \(summary(controlSamples))")
        print("PRESENTATION_SEARCH_BENCHMARK products=\(count) \(summary(structuredSamples))")
        print("PRESENTATION_FACET_BENCHMARK products=\(count) \(summary(facetSamples))")
        print("PRESENTATION_SEARCH_MEMORY products=\(count) empty_bytes=\(emptyResident ?? 0) indexed_bytes=\(indexedResident ?? 0) queried_bytes=\(queriedResident ?? 0)")
    }

    private static func residentBytes() -> UInt64? {
        #if canImport(Darwin)
        var info = task_basic_info_64()
        var count = mach_msg_type_number_t(MemoryLayout<task_basic_info_64>.size / MemoryLayout<integer_t>.size)
        let result = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { rebound in
                task_info(mach_task_self_, task_flavor_t(TASK_BASIC_INFO_64), rebound, &count)
            }
        }
        guard result == KERN_SUCCESS else { return nil }
        return info.resident_size
        #else
        return nil
        #endif
    }
}
