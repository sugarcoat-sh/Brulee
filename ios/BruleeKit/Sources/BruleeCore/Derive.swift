import CArgon2
import Foundation
#if canImport(CryptoKit)
import CryptoKit
#else
import Crypto
#endif

/**
 * Port of core/derive.ts. Every output must match the TypeScript byte for
 * byte; DeriveTests checks it against core/vectors.json (as the Android
 * port, online.brulee.core.Derive, does). Only what the app and AutoFill
 * need: I, service passwords, legacy passwords and keyCheck.
 */
public enum Derive {
    public static let argon2Salt = "app-v1:argon2id"
    public static let argon2MemoryKiB = 64 * 1024
    public static let argon2Iterations = 3
    public static let legacyIterations = 65_536

    static let base58 = Array("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".utf8)
    static let symbols = Array("!#$%&*+-=?@^_".utf8)

    /// Character presets, as in PRESETS.
    public enum Preset: String, Codable, CaseIterable, Sendable {
        case base58, symbols, pin

        var alphabet: [UInt8] {
            switch self {
            case .base58: return Derive.base58
            case .symbols: return Derive.base58 + Derive.symbols
            case .pin: return Array("0123456789".utf8)
            }
        }

        public var lengths: [Int] {
            self == .pin ? [4, 6, 8] : [16, 20, 24, 32]
        }

        /// upper, lower, digit, symbol
        var requires: (Bool, Bool, Bool, Bool) {
            switch self {
            case .base58: return (true, true, true, false)
            case .symbols: return (true, true, true, true)
            case .pin: return (false, false, false, false)
            }
        }
    }

    public enum DeriveError: Error, Equatable {
        case argon2(Int32)
        case badLength(Int, Preset)
        case badCounter
        case exhausted
    }

    // MARK: primitives

    public static func hmacSha256(key: Data, _ data: Data) -> Data {
        // HMAC pads short keys with zeros, so an empty key is 32 zero bytes.
        let k = SymmetricKey(data: key.isEmpty ? Data(count: 32) : key)
        return Data(HMAC<SHA256>.authenticationCode(for: data, using: k))
    }

    /// RFC 5869 HKDF-SHA256. An empty salt means HashLen zero bytes, as in noble.
    public static func hkdf(ikm: Data, salt: Data, info: Data, length: Int) -> Data {
        let prk = hmacSha256(key: salt.isEmpty ? Data(count: 32) : salt, ikm)
        var out = Data()
        var t = Data()
        var i: UInt8 = 1
        while out.count < length {
            t = hmacSha256(key: prk, t + info + Data([i]))
            out.append(t.prefix(length - out.count))
            i &+= 1
        }
        return out
    }

    public static func sha256(_ data: Data) -> Data {
        Data(SHA256.hash(data: data))
    }

    public static func argon2id(password: Data, salt: Data, memoryKiB: Int, iterations: Int) throws -> Data {
        var out = [UInt8](repeating: 0, count: 32)
        let status: Int32 = password.withUnsafeBytes { pwd in
            salt.withUnsafeBytes { s in
                argon2id_hash_raw(UInt32(iterations), UInt32(memoryKiB), 1,
                                  pwd.baseAddress, pwd.count,
                                  s.baseAddress, s.count,
                                  &out, out.count)
            }
        }
        guard status == ARGON2_OK.rawValue else { throw DeriveError.argon2(status) }
        return Data(out)
    }

    // MARK: JavaScript string semantics

    /// String.prototype.trim(): JS whitespace and line terminators.
    public static func jsTrim(_ s: String) -> String {
        let scalars = s.unicodeScalars
        guard let first = scalars.firstIndex(where: { !isJsSpace($0) }) else { return "" }
        let last = scalars.lastIndex(where: { !isJsSpace($0) })!
        return String(scalars[first...last])
    }

    static func isJsSpace(_ c: Unicode.Scalar) -> Bool {
        switch c.value {
        case 0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0xFEFF, 0x2028, 0x2029: return true
        default: return c.properties.generalCategory == .spaceSeparator
        }
    }

    /**
     * String.prototype.toLowerCase(): Unicode default full lowercase mapping,
     * including the final-sigma rule (Swift's lowercased() maps Σ to σ always).
     */
    public static func jsLower(_ s: String) -> String {
        let scalars = Array(s.unicodeScalars)
        var out = String.UnicodeScalarView()
        for (i, c) in scalars.enumerated() {
            if c.value == 0x03A3, isFinalSigma(scalars, i) {
                out.append(Unicode.Scalar(0x03C2)!)
            } else {
                out.append(contentsOf: c.properties.lowercaseMapping.unicodeScalars)
            }
        }
        return String(out)
    }

    /// Final_Sigma: a cased letter before (skipping case-ignorables), none after.
    private static func isFinalSigma(_ s: [Unicode.Scalar], _ i: Int) -> Bool {
        var j = i - 1
        while j >= 0, s[j].properties.isCaseIgnorable { j -= 1 }
        guard j >= 0, s[j].properties.isCased else { return false }
        var k = i + 1
        while k < s.count, s[k].properties.isCaseIgnorable { k += 1 }
        return !(k < s.count && s[k].properties.isCased)
    }

    public static func norm(_ s: String) -> String {
        jsLower(jsTrim(s))
    }

    // MARK: derivations

    /// The slow step (Argon2id, 64 MiB). Never on the main thread.
    public static func deriveI(master: String) throws -> Data {
        try argon2id(password: Data(master.utf8), salt: Data(argon2Salt.utf8),
                     memoryKiB: argon2MemoryKiB, iterations: argon2Iterations)
    }

    public static func keyCheck(I: Data, username: String) -> String {
        hmacSha256(key: I, Data("app-v1:key-check:\(norm(username))".utf8)).base64EncodedString()
    }

    public static func serviceSeed(I: Data, serviceName: String, counter: Int) -> Data {
        hmacSha256(key: I, Data("app-v1:service:\(norm(serviceName)):\(counter)".utf8))
    }

    public static func servicePassword(I: Data, serviceName: String, preset: Preset, length: Int, counter: Int) throws -> String {
        guard preset.lengths.contains(length) else { throw DeriveError.badLength(length, preset) }
        guard counter >= 1 else { throw DeriveError.badCounter }

        let seed = serviceSeed(I: I, serviceName: serviceName, counter: counter)
        let alphabet = preset.alphabet
        let n = alphabet.count
        let limit = 256 - (256 % n)
        for attempt in 0..<1000 {
            let stream = hkdf(ikm: seed, salt: Data(), info: Data("app-v1:charset:\(preset.rawValue):\(length):\(attempt)".utf8), length: 255)
            var password: [UInt8] = []
            password.reserveCapacity(length)
            for v in stream {
                if Int(v) >= limit { continue }
                password.append(alphabet[Int(v) % n])
                if password.count == length { break }
            }
            if password.count == length, satisfies(preset, password) {
                return String(decoding: password, as: UTF8.self)
            }
        }
        throw DeriveError.exhausted
    }

    private static func satisfies(_ preset: Preset, _ p: [UInt8]) -> Bool {
        var upper = false, lower = false, digit = false, symbol = false
        for c in p {
            switch c {
            case UInt8(ascii: "A")...UInt8(ascii: "Z"): upper = true
            case UInt8(ascii: "a")...UInt8(ascii: "z"): lower = true
            case UInt8(ascii: "0")...UInt8(ascii: "9"): digit = true
            default: symbol = true
            }
        }
        let r = preset.requires
        return (!r.0 || upper) && (!r.1 || lower) && (!r.2 || digit) && (!r.3 || symbol)
    }

    private static let hex = Array("0123456789abcdef".utf8)

    /// hashpass.online: master + "-" + service.toLowerCase(), sha256-hex 65,536 times.
    public static func legacyPassword(master: String, serviceName: String) -> String {
        var input = Data("\(master)-\(jsLower(serviceName))".utf8)
        var hexed = [UInt8](repeating: 0, count: 64)
        for _ in 0..<legacyIterations {
            let digest = SHA256.hash(data: input)
            var j = 0
            for b in digest {
                hexed[j] = hex[Int(b >> 4)]
                hexed[j + 1] = hex[Int(b & 0xF)]
                j += 2
            }
            input = Data(hexed)
        }
        var chars = Array(hexed.prefix(16))
        chars[0] = UInt8(ascii: "z")
        chars[4] = UInt8(ascii: "7")
        chars[9] = UInt8(ascii: "H")
        chars[15] = UInt8(ascii: "!")
        return String(decoding: chars, as: UTF8.self)
    }
}
