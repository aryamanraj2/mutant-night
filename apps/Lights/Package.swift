// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Lights",
    platforms: [.macOS(.v14), .iOS(.v17)],
    products: [.library(name: "Lights", targets: ["Lights"])],
    targets: [
        .target(name: "Lights"),
        .testTarget(name: "LightsTests", dependencies: ["Lights"], resources: [.copy("golden.json"), .copy("night.json")]),
    ]
)
