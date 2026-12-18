import Foundation
@testable import BruleeCore
import XCTest

/// Every platform must reproduce core/vectors.json exactly.
final class DeriveTests: XCTestCase {
    static let vectors: [String: Any] = {
        // Tests/BruleeCoreTests/DeriveTests.swift → repository root.
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { url.deleteLastPathComponent() }
        let data = try! Data(contentsOf: url.appendingPathComponent("core/vectors.json"))
        return try! JSONSerialization.jsonObject(with: data) as! [String: Any]
    }()

    private func hex(_ d: Data) -> String {
        d.map { String(format: "%02x", $0) }.joined()
    }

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

    func testLegacy() {
        for v in Self.vectors["legacy"] as! [[String: Any]] {
            XCTAssertEqual(Derive.legacyPassword(master: v["master"] as! String, serviceName: v["service"] as! String),
                           v["password"] as? String, "\(v)")
        }
    }

    func testV1() throws {
        for v in Self.vectors["v1"] as! [[String: Any]] {
            let I = try Derive.deriveI(master: v["master"] as! String)
            XCTAssertEqual(hex(I), v["I"] as? String)
            XCTAssertEqual(Derive.keyCheck(I: I, username: v["username"] as! String), v["keyCheck"] as? String)
            for p in v["passwords"] as! [[String: Any]] {
                let rule = p["rule"] as! [String: Any]
                let got = try Derive.servicePassword(I: I, serviceName: p["service"] as! String,
                                                     preset: Derive.Preset(rawValue: rule["preset"] as! String)!,
                                                     length: rule["length"] as! Int, counter: rule["counter"] as! Int)
                XCTAssertEqual(got, p["password"] as? String, "\(p)")
            }
        }
    }

    func testIndexServicePassword() throws {
        let v = (Self.vectors["v1"] as! [[String: Any]])[0]
        let p = (v["passwords"] as! [[String: Any]])[0]
        let rule = p["rule"] as! [String: Any]
        let json = """
        {"id":"s1","name":"x","domain":"example.com","derivationName":\(String(data: try JSONSerialization.data(withJSONObject: [p["service"]!], options: .fragmentsAllowed), encoding: .utf8)!.dropFirst().dropLast()),
         "usernames":["a"],"preset":"\(rule["preset"]!)","length":\(rule["length"]!),"counter":\(rule["counter"]!),"legacy":false}
        """
        let service = try JSONDecoder().decode(IndexService.self, from: Data(json.utf8))
        let I = try Derive.deriveI(master: v["master"] as! String)
        XCTAssertEqual(try service.password(I: I, master: v["master"] as! String), p["password"] as? String)
    }

    func testHkdfEmptySaltMatchesRfc5869Case3() {
        let ikm = unhex("0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b")
        XCTAssertEqual(hex(Derive.hkdf(ikm: ikm, salt: Data(), info: Data(), length: 42)),
                       "8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8")
    }

    func testJsTrim() {
        XCTAssertEqual(Derive.jsTrim(" \u{FEFF} a b \u{2003}\t"), "a b")
        XCTAssertEqual(Derive.jsTrim(" \u{3000} "), "")
    }

    /// Reference values from node's String.prototype.toLowerCase.
    func testJsLower() {
        let cases: [(String, String)] = [
            ("ΟΔΟΣ", "οδο\u{03C2}"),
            ("ΣΑΣ.", "σας."),
            ("Σ", "σ"),
            ("AΣ b", "aς b"),
            ("İstanbul", "i\u{0307}stanbul"),
            ("ẞ STRASSE", "ß strasse"),
            ("ǅungla", "ǆungla"),
        ]
        for (input, expected) in cases {
            XCTAssertEqual(Derive.jsLower(input), expected, input)
        }
    }

    func testMatcher() throws {
        let s = try JSONDecoder().decode(IndexService.self, from: Data(#"{"id":"1","domain":"github.com"}"#.utf8))
        XCTAssertTrue(ServiceMatcher.matches(s, pageHost: "github.com"))
        XCTAssertTrue(ServiceMatcher.matches(s, pageHost: "https://www.github.com/login"))
        XCTAssertTrue(ServiceMatcher.matches(s, pageHost: "gist.github.com"))
        XCTAssertFalse(ServiceMatcher.matches(s, pageHost: "notgithub.com"))
        XCTAssertFalse(ServiceMatcher.matches(s, pageHost: "github.com.evil.io"))
        XCTAssertEqual(s.derivationName, "github.com")
        XCTAssertEqual(s.preset, .base58)
        XCTAssertEqual(s.length, 20)
    }
}
