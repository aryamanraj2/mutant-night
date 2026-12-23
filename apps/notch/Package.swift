// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Notch",
    platforms: [.macOS(.v14)],
    dependencies: [.package(path: "../Lights")],
    targets: [.executableTarget(name: "Notch", dependencies: ["Lights"])]
)
