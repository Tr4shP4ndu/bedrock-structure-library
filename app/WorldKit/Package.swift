// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "WorldKit",
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [.library(name: "WorldKit", targets: ["WorldKit"])],
    targets: [
        .target(name: "WorldKit"),
        .executableTarget(name: "worldtool", dependencies: ["WorldKit"]),
        .testTarget(name: "WorldKitTests", dependencies: ["WorldKit"]),
    ]
)
