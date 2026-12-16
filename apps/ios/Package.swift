// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "InterMEDNative",
    defaultLocalization: "ro",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "InterMEDCore", targets: ["InterMEDCore"])],
    targets: [
        .target(name: "InterMEDCore"),
        .testTarget(name: "InterMEDCoreTests", dependencies: ["InterMEDCore"])
    ]
)
