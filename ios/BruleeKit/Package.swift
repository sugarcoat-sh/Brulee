// swift-tools-version: 5.9
import PackageDescription

/*
 * Shared by the iOS app (BruleeNativePlugin) and its AutoFill extension.
 *
 *  - CArgon2       phc-winner-argon2 reference C (CC0 / Apache-2.0), unmodified.
 *  - BruleeCore  Port of core/derive.ts. Pure Swift + CryptoKit; runs on
 *                  Linux too (swift-crypto), so its tests check core/vectors.json
 *                  without a Mac:  scripts/ios-core-test.sh
 *  - BruleeVault Keychain locks, the autofill index and the AutoFill
 *                  credential identities. Apple platforms only.
 */

var dependencies: [Package.Dependency] = []
var coreDependencies: [Target.Dependency] = ["CArgon2"]
#if os(Linux)
dependencies.append(.package(url: "https://github.com/apple/swift-crypto.git", from: "3.0.0"))
coreDependencies.append(.product(name: "Crypto", package: "swift-crypto"))
#endif

var products: [Product] = [.library(name: "BruleeCore", targets: ["BruleeCore"])]
var targets: [Target] = [
    .target(
        name: "CArgon2",
        exclude: ["LICENSE"],
        cSettings: [.define("ARGON2_NO_THREADS")]
    ),
    .target(name: "BruleeCore", dependencies: coreDependencies),
    .testTarget(name: "BruleeCoreTests", dependencies: ["BruleeCore"]),
]
#if !os(Linux)
products.append(.library(name: "BruleeVault", targets: ["BruleeVault"]))
targets.append(.target(name: "BruleeVault", dependencies: ["BruleeCore"]))
#endif

let package = Package(
    name: "BruleeKit",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: products,
    dependencies: dependencies,
    targets: targets
)
