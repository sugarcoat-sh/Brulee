import Foundation

/*
 * The autofill index the app hands the native side (src/lib/nativeSync.ts):
 * identity metadata and, per identity, what each service's password is
 * derived from. Never any secrets.
 */

/// One identity, as NativeIdentity in src/lib/native.ts.
public struct IndexIdentity: Codable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var hue: Double
    /// none | pin | biometric | master
    public var lock: String
    public var username: String
    public var keyCheck: String

    public init(id: String, name: String, hue: Double, lock: String, username: String, keyCheck: String) {
        self.id = id
        self.name = name
        self.hue = hue
        self.lock = lock
        self.username = username
        self.keyCheck = keyCheck
    }
}

/// A passkey the identity owns, as IndexPasskey in src/lib/passkeys.ts. The key itself is derived.
public struct IndexPasskey: Codable, Equatable, Sendable {
    /// base64url
    public var credentialId: String
    public var rpId: String
    /// base64url
    public var userHandle: String
    public var username: String
    public var displayName: String?

    public init(credentialId: String, rpId: String, userHandle: String, username: String, displayName: String? = nil) {
        self.credentialId = credentialId
        self.rpId = rpId
        self.userHandle = userHandle
        self.username = username
        self.displayName = displayName
    }
}

/**
 * A passkey created or used by the AutoFill extension, queued for the app
 * (PasskeyEvent in src/lib/passkeys.ts), which writes it into the identity's
 * record next time the identity is open.
 */
public struct PasskeyEvent: Codable, Equatable, Sendable {
    /// created | used
    public var type: String
    public var identityId: String
    public var credentialId: String
    public var rpId: String?
    public var userHandle: String?
    public var username: String?
    public var displayName: String?
    public var createdAt: Double?
    public var createdOn: String?
    public var usedAt: Double?

    public static func created(identityId: String, passkey: IndexPasskey, at: Date = Date()) -> PasskeyEvent {
        PasskeyEvent(type: "created", identityId: identityId, credentialId: passkey.credentialId, rpId: passkey.rpId,
                     userHandle: passkey.userHandle, username: passkey.username, displayName: passkey.displayName,
                     createdAt: (at.timeIntervalSince1970 * 1000).rounded(), createdOn: "ios", usedAt: nil)
    }

    public static func used(identityId: String, credentialId: String, at: Date = Date()) -> PasskeyEvent {
        PasskeyEvent(type: "used", identityId: identityId, credentialId: credentialId, rpId: nil, userHandle: nil, username: nil,
                     displayName: nil, createdAt: nil, createdOn: nil, usedAt: (at.timeIntervalSince1970 * 1000).rounded())
    }

    /// The passkey a "created" event describes.
    public var passkey: IndexPasskey? {
        guard type == "created", let rpId, let userHandle, let username else { return nil }
        return IndexPasskey(credentialId: credentialId, rpId: rpId, userHandle: userHandle, username: username, displayName: displayName)
    }
}

/// One service, as NativeService in src/lib/native.ts.
public struct IndexService: Codable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var domain: String
    /// derivationDomain || domain: the exact input to the derivation.
    public var derivationName: String
    /// Password usernames; empty when the service only has passkeys.
    public var usernames: [String]
    public var passkeys: [IndexPasskey]
    public var preset: Derive.Preset
    public var length: Int
    public var counter: Int
    public var legacy: Bool

    public init(id: String, name: String, domain: String, derivationName: String, usernames: [String], passkeys: [IndexPasskey] = [],
                preset: Derive.Preset, length: Int, counter: Int, legacy: Bool) {
        self.id = id
        self.name = name
        self.domain = domain
        self.derivationName = derivationName
        self.usernames = usernames
        self.passkeys = passkeys
        self.preset = preset
        self.length = length
        self.counter = counter
        self.legacy = legacy
    }

    private enum CodingKeys: String, CodingKey {
        case id, name, domain, derivationName, usernames, passkeys, preset, length, counter, legacy
    }

    /// Lenient like the Android side: missing rule fields fall back to the defaults.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decodeIfPresent(String.self, forKey: .name) ?? ""
        domain = try c.decodeIfPresent(String.self, forKey: .domain) ?? ""
        derivationName = try c.decodeIfPresent(String.self, forKey: .derivationName) ?? domain
        usernames = try c.decodeIfPresent([String].self, forKey: .usernames) ?? []
        passkeys = try c.decodeIfPresent([IndexPasskey].self, forKey: .passkeys) ?? []
        preset = try c.decodeIfPresent(Derive.Preset.self, forKey: .preset) ?? .base58
        length = try c.decodeIfPresent(Int.self, forKey: .length) ?? 20
        counter = try c.decodeIfPresent(Int.self, forKey: .counter) ?? 1
        legacy = try c.decodeIfPresent(Bool.self, forKey: .legacy) ?? false
    }

    /// The password, from an unlocked identity (I and master).
    public func password(I: Data, master: String) throws -> String {
        if legacy { return Derive.legacyPassword(master: master, serviceName: derivationName) }
        return try Derive.servicePassword(I: I, serviceName: derivationName, preset: preset, length: length, counter: counter)
    }
}

/**
 * Which services fit the site being filled: the page's host equals the
 * service's domain or is a subdomain of it (same rule as the Android
 * autofill's Matcher for web pages).
 */
public enum ServiceMatcher {
    public static func host(_ value: String) -> String {
        var h = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if let r = h.range(of: "://") { h = String(h[r.upperBound...]) }
        if let cut = h.firstIndex(where: { "/?#:".contains($0) }) { h = String(h[..<cut]) }
        if h.hasPrefix("www.") { h.removeFirst(4) }
        return h
    }

    public static func matches(_ service: IndexService, pageHost: String) -> Bool {
        let page = host(pageHost)
        guard !page.isEmpty else { return false }
        for candidate in [service.domain, service.derivationName] {
            let h = host(candidate)
            if !h.isEmpty, h.contains("."), page == h || page.hasSuffix("." + h) { return true }
        }
        return false
    }
}
