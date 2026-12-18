import Foundation
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

/**
 * Port of core/passkey.ts: derived ES256 passkeys. PasskeyTests checks the
 * vectors in core/vectors.json.
 */
public enum Passkey {
    public static let aaguid = Data([0x6a, 0x2b, 0x0c, 0x4e, 0x9d, 0x1f, 0x4f, 0x7a, 0x8c, 0x3e, 0x5b, 0x7d, 0x9f, 0x1a, 0x2c, 0x4e])
    static let nonceBytes = 16
    static let tagBytes = 16
    public static let UP: UInt8 = 0x01, UV: UInt8 = 0x04, BE: UInt8 = 0x08, BS: UInt8 = 0x10, AT: UInt8 = 0x40

    public static func normRpId(_ rpId: String) -> String { Derive.norm(rpId) }

    public static func newNonce() -> Data {
        var g = SystemRandomNumberGenerator()
        return Data((0..<nonceBytes).map { _ in UInt8.random(in: 0...255, using: &g) })
    }

    static func tag(I: Data, username: String, rpId: String, nonce: Data) -> Data {
        let label = Data("app-v1:passkey-id:\(Derive.norm(username)):\(normRpId(rpId)):".utf8)
        return Derive.hmacSha256(key: I, label + nonce).prefix(tagBytes)
    }

    public static func credentialId(I: Data, username: String, rpId: String, nonce: Data) -> Data {
        Data([1]) + nonce + tag(I: I, username: username, rpId: rpId, nonce: nonce)
    }

    public static func nonce(of credentialId: Data) -> Data? {
        let id = Data(credentialId)
        guard id.count == 1 + nonceBytes + tagBytes, id.first == 1 else { return nil }
        return id.subdata(in: 1..<(1 + nonceBytes))
    }

    public static func owns(I: Data, username: String, rpId: String, credentialId: Data) -> Bool {
        let id = Data(credentialId)
        guard let nonce = nonce(of: id) else { return false }
        let expected = tag(I: I, username: username, rpId: rpId, nonce: nonce)
        let actual = id.subdata(in: (1 + nonceBytes)..<id.count)
        guard expected.count == actual.count else { return false }
        return zip(expected, actual).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0
    }

    /// The 32-byte scalar: HKDF output (48 bytes) mod (n - 1), plus 1.
    public static func privateScalar(I: Data, username: String, rpId: String, nonce: Data) -> Data {
        let info = Data("app-v1:passkey-key:\(Derive.norm(username)):\(normRpId(rpId)):\(base64url(nonce))".utf8)
        let okm = Derive.hkdf(ikm: I, salt: Data(), info: info, length: 48)
        return U256.reduceScalar(okm)
    }

    public static func privateKey(I: Data, username: String, rpId: String, nonce: Data) throws -> P256.Signing.PrivateKey {
        try P256.Signing.PrivateKey(rawRepresentation: privateScalar(I: I, username: username, rpId: rpId, nonce: nonce))
    }

    /// Uncompressed SEC1 point, 65 bytes.
    public static func publicKey(_ key: P256.Signing.PrivateKey) -> Data {
        key.publicKey.x963Representation
    }

    // MARK: WebAuthn

    public static func coseKey(_ publicKey: Data) -> Data {
        var c = Cbor()
        c.map(5)
        c.int(1); c.int(2)
        c.int(3); c.int(-7)
        c.int(-1); c.int(1)
        c.int(-2); c.bytes(publicKey.subdata(in: 1..<33))
        c.int(-3); c.bytes(publicKey.subdata(in: 33..<65))
        return c.data
    }

    public static func authenticatorData(rpId: String, credentialId: Data? = nil, publicKey: Data? = nil) -> Data {
        let rpIdHash = Derive.sha256(Data(normRpId(rpId).utf8))
        let flags = UP | UV | BE | BS
        guard let credentialId, let publicKey else { return rpIdHash + Data([flags]) + Data(count: 4) }
        let length = Data([UInt8(credentialId.count >> 8), UInt8(credentialId.count & 0xFF)])
        return rpIdHash + Data([flags | AT]) + Data(count: 4) + aaguid + length + credentialId + coseKey(publicKey)
    }

    public static func attestationObject(_ authData: Data) -> Data {
        var c = Cbor()
        c.map(3)
        c.text("fmt"); c.text("none")
        c.text("attStmt"); c.map(0)
        c.text("authData"); c.bytes(authData)
        return c.data
    }

    /// ECDSA-SHA256 over authData ‖ clientDataHash, DER.
    public static func sign(_ key: P256.Signing.PrivateKey, authData: Data, clientDataHash: Data) throws -> Data {
        try key.signature(for: authData + clientDataHash).derRepresentation
    }

    public static func base64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    public static func fromBase64url(_ s: String) -> Data? {
        var b = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b.count % 4 != 0 { b += "=" }
        return Data(base64Encoded: b)
    }

    struct Cbor {
        var data = Data()

        mutating func head(_ major: UInt8, _ value: UInt64) {
            switch value {
            case 0..<24: data.append(major << 5 | UInt8(value))
            case 24..<0x100: data.append(contentsOf: [major << 5 | 24, UInt8(value)])
            case 0x100..<0x10000: data.append(contentsOf: [major << 5 | 25, UInt8(value >> 8), UInt8(value & 0xFF)])
            default: data.append(contentsOf: [major << 5 | 26, UInt8((value >> 24) & 0xFF), UInt8((value >> 16) & 0xFF), UInt8((value >> 8) & 0xFF), UInt8(value & 0xFF)])
            }
        }

        mutating func int(_ v: Int) { v >= 0 ? head(0, UInt64(v)) : head(1, UInt64(-1 - v)) }
        mutating func bytes(_ b: Data) { head(2, UInt64(b.count)); data.append(b) }
        mutating func text(_ s: String) { let b = Data(s.utf8); head(3, UInt64(b.count)); data.append(b) }
        mutating func map(_ n: Int) { head(5, UInt64(n)) }
    }
}

/// Just enough fixed-width arithmetic to reduce a 384-bit value mod (n - 1).
enum U256 {
    /// P-256 group order n, minus one, as big-endian 64-bit limbs.
    static let nMinus1: [UInt64] = [0xFFFF_FFFF_0000_0000, 0xFFFF_FFFF_FFFF_FFFF, 0xBCE6_FAAD_A717_9E84, 0xF3B9_CAC2_FC63_2550]

    static func reduceScalar(_ bytes: Data) -> Data {
        // r = (r * 256 + byte) mod m, one byte at a time; r stays < m, 5 limbs of headroom.
        var r: [UInt64] = [0, 0, 0, 0, 0]
        let m: [UInt64] = [0] + nMinus1
        for byte in bytes {
            var carry = UInt64(byte)
            for i in stride(from: 4, through: 0, by: -1) {
                let v = r[i]
                r[i] = (v << 8) | carry
                carry = v >> 56
            }
            while !less(r, m) { r = subtract(r, m) }
        }
        // + 1 (cannot overflow 256 bits: r < n - 1).
        var i = 4
        while true {
            r[i] &+= 1
            if r[i] != 0 || i == 0 { break }
            i -= 1
        }
        var out = Data()
        for limb in r[1...] { for s in stride(from: 56, through: 0, by: -8) { out.append(UInt8((limb >> UInt64(s)) & 0xFF)) } }
        return out
    }

    static func less(_ a: [UInt64], _ b: [UInt64]) -> Bool {
        for i in 0..<a.count where a[i] != b[i] { return a[i] < b[i] }
        return false
    }

    static func subtract(_ a: [UInt64], _ b: [UInt64]) -> [UInt64] {
        var out = a
        var borrow: UInt64 = 0
        for i in stride(from: a.count - 1, through: 0, by: -1) {
            let (d1, o1) = a[i].subtractingReportingOverflow(b[i])
            let (d2, o2) = d1.subtractingReportingOverflow(borrow)
            out[i] = d2
            borrow = (o1 || o2) ? 1 : 0
        }
        return out
    }
}
