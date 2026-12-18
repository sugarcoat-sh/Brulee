import Foundation
@testable import BruleeCore
import XCTest
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

final class PasskeyTests: XCTestCase {
    private func hex(_ d: Data) -> String { d.map { String(format: "%02x", $0) }.joined() }

    private func unhex(_ h: String) -> Data {
        var out = Data()
        var i = h.startIndex
        while i < h.endIndex {
            let j = h.index(i, offsetBy: 2)
            out.append(UInt8(h[i..<j], radix: 16)!)
            i = j
        }
        return out
    }

    func testVectors() throws {
        let v1 = DeriveTests.vectors["v1"] as! [[String: Any]]
        for p in DeriveTests.vectors["passkeys"] as! [[String: Any]] {
            let username = p["username"] as! String
            let rpId = p["rpId"] as! String
            let I = unhex(v1.first { $0["username"] as? String == username }!["I"] as! String)
            let nonce = unhex(p["nonce"] as! String)
            let id = Passkey.credentialId(I: I, username: username, rpId: rpId, nonce: nonce)
            XCTAssertEqual(hex(id), p["credentialId"] as? String)
            let key = try Passkey.privateKey(I: I, username: username, rpId: rpId, nonce: nonce)
            XCTAssertEqual(hex(Passkey.publicKey(key)), p["publicKey"] as? String, "\(p)")
            XCTAssertTrue(Passkey.owns(I: I, username: username, rpId: rpId, credentialId: id))
            XCTAssertFalse(Passkey.owns(I: I, username: username, rpId: "other.example", credentialId: id))
            XCTAssertEqual(Passkey.nonce(of: id), nonce)
        }
    }

    func testSignatureVerifies() throws {
        let key = try Passkey.privateKey(I: Data(count: 32), username: "alice", rpId: "example.com", nonce: Data(count: 16))
        let authData = Passkey.authenticatorData(rpId: "example.com")
        let cdh = Derive.sha256(Data("{}".utf8))
        let sig = try P256.Signing.ECDSASignature(derRepresentation: Passkey.sign(key, authData: authData, clientDataHash: cdh))
        XCTAssertTrue(key.publicKey.isValidSignature(sig, for: authData + cdh))
        XCTAssertEqual(authData.count, 37)
        let reg = Passkey.authenticatorData(rpId: "example.com", credentialId: Data(count: 33), publicKey: Passkey.publicKey(key))
        XCTAssertEqual(reg[32], 0x5D)
    }

    func testScalarReduction() {
        // All-ones input reduces below n and is never zero.
        let s = U256.reduceScalar(Data(repeating: 0xFF, count: 48))
        XCTAssertEqual(s.count, 32)
        XCTAssertNotEqual(s, Data(count: 32))
    }
}
