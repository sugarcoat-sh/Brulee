import Foundation
@testable import BruleeCore
import XCTest

/// The index and passkey events as the app sends and reads them (src/lib/nativeSync.ts, src/lib/passkeys.ts).
final class IndexTests: XCTestCase {
    func testServiceWithPasskeysDecodes() throws {
        let json = """
        [{"id":"s1","name":"Example","domain":"example.com","derivationName":"example.com","usernames":[],
          "passkeys":[{"credentialId":"AQID","rpId":"example.com","userHandle":"dXNlcg","username":"alice@example.com","displayName":"Alice"}],
          "preset":"base58","length":20,"counter":1,"legacy":false},
         {"id":"s2","name":"Old","domain":"old.example","usernames":["bob"]}]
        """
        let services = try JSONDecoder().decode([IndexService].self, from: Data(json.utf8))
        XCTAssertEqual(services[0].passkeys.first?.displayName, "Alice")
        XCTAssertTrue(services[0].usernames.isEmpty)
        XCTAssertEqual(services[1].passkeys, [], "an index from before passkeys still decodes")
    }

    func testEventsEncodeLikeTheApp() throws {
        let passkey = IndexPasskey(credentialId: "AQID", rpId: "example.com", userHandle: "dXNlcg", username: "alice")
        let created = PasskeyEvent.created(identityId: "id1", passkey: passkey, at: Date(timeIntervalSince1970: 1.5))
        let object = try JSONSerialization.jsonObject(with: JSONEncoder().encode(created)) as! [String: Any]
        XCTAssertEqual(Set(object.keys), ["type", "identityId", "credentialId", "rpId", "userHandle", "username", "createdAt", "createdOn"])
        XCTAssertEqual(object["createdAt"] as? Double, 1500)
        XCTAssertEqual(object["createdOn"] as? String, "ios")
        XCTAssertEqual(created.passkey, passkey)

        let used = PasskeyEvent.used(identityId: "id1", credentialId: "AQID", at: Date(timeIntervalSince1970: 2))
        let usedObject = try JSONSerialization.jsonObject(with: JSONEncoder().encode(used)) as! [String: Any]
        XCTAssertEqual(Set(usedObject.keys), ["type", "identityId", "credentialId", "usedAt"])
        XCTAssertNil(used.passkey)
    }
}
