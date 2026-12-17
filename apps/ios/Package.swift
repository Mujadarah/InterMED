// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "InterMEDNative",
    defaultLocalization: "ro",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "InterMEDCore", targets: ["InterMEDCore"])],
    targets: [
        .systemLibrary(name: "CZlib", pkgConfig: "zlib", providers: [.apt(["zlib1g-dev"])]),
        .target(name: "InterMEDCore", dependencies: ["CZlib"]),
        .testTarget(name: "InterMEDCoreTests", dependencies: ["InterMEDCore"], resources: [.copy("Fixtures")])
    ]
)
