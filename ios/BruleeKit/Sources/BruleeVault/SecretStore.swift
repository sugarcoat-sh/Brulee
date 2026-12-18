import Foundation
import BruleeCore
import LocalAuthentication
import Security

/**
 * Where identity locks and the autofill index live on iOS, shared by the app
 * (BruleeNativePlugin) and the AutoFill extension through a shared keychain
 * access group: both targets list `$(AppIdentifierPrefix)online.brulee.shared`
 * first in keychain-access-groups, so it is the default group for every item
 * below and no group needs naming in code.
 *
 * One generic-password item per identity, its service naming the lock:
 *  - online.brulee.secret.none       AfterFirstUnlockThisDeviceOnly, no user presence.
 *  - online.brulee.secret.pin        WhenUnlockedThisDeviceOnly + .applicationPassword:
 *                                      the keychain itself checks the PIN (bound to this
 *                                      device's keys), so AutoFill needs no 64 MiB Argon2.
 *  - online.brulee.secret.biometric  WhenPasscodeSetThisDeviceOnly + .biometryCurrentSet;
 *                                      dropped if Face ID / Touch ID enrolment changes.
 * Data is {"I": base64, "master": string}, as on Android and the web.
 *
 * The index is online.brulee.index / identities and services.<id>.
 */
public final class SecretStore: @unchecked Sendable {
    public static let shared = SecretStore()

    public enum Kind: String, CaseIterable, Sendable {
        case none, pin, biometric
        var service: String { "online.brulee.secret.\(rawValue)" }
    }

    public struct LockError: LocalizedError, Sendable {
        public let message: String
        public init(_ message: String) { self.message = message }
        public var errorDescription: String? { message }
    }

    /// {I, master} for one identity.
    public struct Secret: Sendable {
        public var I: Data
        public var master: String
        public init(I: Data, master: String) {
            self.I = I
            self.master = master
        }
    }

    private static let indexService = "online.brulee.index"

    public init() {}

    // MARK: secrets

    public func store(identityId: String, kind: Kind, secret: Secret, pin: String?) throws {
        let data = try JSONSerialization.data(withJSONObject: ["I": secret.I.base64EncodedString(), "master": secret.master])
        remove(identityId: identityId, keepIndex: true)

        var query = base(kind.service, identityId)
        query[kSecValueData] = data
        switch kind {
        case .none:
            query[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        case .pin:
            guard let pin, pin.range(of: #"^\d{4,12}$"#, options: .regularExpression) != nil else {
                throw LockError("Use a PIN of 4–12 digits.")
            }
            query[kSecAttrAccessControl] = try accessControl(kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .applicationPassword)
            query[kSecUseAuthenticationContext] = pinContext(pin)
        case .biometric:
            query[kSecAttrAccessControl] = try accessControl(kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet)
        }
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else {
            if kind == .biometric { throw LockError("Set up Face ID or Touch ID (and a passcode) on this device first.") }
            throw LockError("Couldn’t save the lock on this device (\(status)).")
        }
    }

    public func remove(identityId: String, keepIndex: Bool = false) {
        for kind in Kind.allCases {
            SecItemDelete(base(kind.service, identityId) as CFDictionary)
        }
        if !keepIndex { SecItemDelete(base(Self.indexService, "services.\(identityId)") as CFDictionary) }
    }

    /// The lock stored for an identity, without prompting; nil for master-only.
    public func kind(of identityId: String) -> Kind? {
        let context = LAContext()
        context.interactionNotAllowed = true
        for kind in Kind.allCases {
            var query = base(kind.service, identityId)
            query[kSecMatchLimit] = kSecMatchLimitOne
            query[kSecUseAuthenticationContext] = context
            let status = SecItemCopyMatching(query as CFDictionary, nil)
            if status == errSecSuccess || status == errSecInteractionNotAllowed { return kind }
        }
        return nil
    }

    /**
     * Opens identities. Biometric ones share one Face ID / Touch ID prompt
     * (one evaluated LAContext opens every item). Blocking: call off the main
     * thread. Returns what opened; throws only if nothing did.
     */
    public func load(identityIds: [String], pin: String?, reason: String) throws -> [String: Secret] {
        let kinds = Dictionary(uniqueKeysWithValues: identityIds.map { ($0, kind(of: $0)) })
        var biometricContext: LAContext?
        if kinds.values.contains(where: { $0 == .biometric }) {
            biometricContext = try authenticateBiometrics(reason: reason)
        }

        var out: [String: Secret] = [:]
        var firstError: Error?
        for id in identityIds {
            do {
                guard let kind = kinds[id] ?? nil else { throw LockError("This device has no saved unlock for that identity.") }
                var query = base(kind.service, id)
                query[kSecReturnData] = true
                query[kSecMatchLimit] = kSecMatchLimitOne
                switch kind {
                case .none: break
                case .pin:
                    guard let pin, !pin.isEmpty else { throw LockError("Enter the PIN.") }
                    query[kSecUseAuthenticationContext] = pinContext(pin)
                case .biometric:
                    query[kSecUseAuthenticationContext] = biometricContext
                }
                var result: CFTypeRef?
                let status = SecItemCopyMatching(query as CFDictionary, &result)
                switch status {
                case errSecSuccess:
                    out[id] = try decode(result as? Data)
                case errSecAuthFailed where kind == .pin, errSecInteractionNotAllowed where kind == .pin:
                    throw LockError("Wrong PIN.")
                case errSecUserCanceled:
                    throw LockError(kind == .biometric ? "Biometric unlock was cancelled." : "Unlock was cancelled.")
                case errSecItemNotFound where kind == .biometric:
                    throw LockError("Your Face ID or Touch ID changed, so biometric unlock was reset. Use the master password.")
                default:
                    throw LockError("Unlock failed (\(status)).")
                }
            } catch {
                if firstError == nil { firstError = error }
            }
        }
        if out.isEmpty, let firstError { throw firstError }
        return out
    }

    public func load(identityId: String, pin: String?, reason: String) throws -> Secret {
        guard let secret = try load(identityIds: [identityId], pin: pin, reason: reason)[identityId] else {
            throw LockError("This device has no saved unlock for that identity.")
        }
        return secret
    }

    public static var biometricsAvailable: Bool {
        LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    }

    private func authenticateBiometrics(reason: String) throws -> LAContext {
        let context = LAContext()
        context.localizedFallbackTitle = ""
        let done = DispatchSemaphore(value: 0)
        var failure: Error?
        context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { ok, error in
            if !ok { failure = error ?? LockError("Biometric unlock was cancelled.") }
            done.signal()
        }
        done.wait()
        if let failure {
            switch (failure as? LAError)?.code {
            case .userCancel?, .systemCancel?, .appCancel?, .userFallback?:
                throw LockError("Biometric unlock was cancelled.")
            case .biometryLockout?:
                throw LockError("Face ID / Touch ID is locked. Unlock your phone with its passcode, then try again.")
            case .biometryNotEnrolled?, .biometryNotAvailable?, .passcodeNotSet?:
                throw LockError("Face ID / Touch ID isn’t set up on this device. Use the master password.")
            default:
                throw LockError(failure.localizedDescription)
            }
        }
        return context
    }

    // MARK: autofill index (no secrets)

    public func setIdentities(_ identities: [IndexIdentity]) throws {
        try putIndex("identities", JSONEncoder().encode(identities))
    }

    public func identities() -> [IndexIdentity] {
        guard let data = getIndex("identities") else { return [] }
        return (try? JSONDecoder().decode([IndexIdentity].self, from: data)) ?? []
    }

    public func identity(_ id: String) -> IndexIdentity? {
        identities().first { $0.id == id }
    }

    public func setServices(identityId: String, _ services: [IndexService]) throws {
        if services.isEmpty {
            SecItemDelete(base(Self.indexService, "services.\(identityId)") as CFDictionary)
        } else {
            try putIndex("services.\(identityId)", JSONEncoder().encode(services))
        }
    }

    public func services(identityId: String) -> [IndexService] {
        guard let data = getIndex("services.\(identityId)") else { return [] }
        return (try? JSONDecoder().decode([IndexService].self, from: data)) ?? []
    }

    /// Every indexed service with its identity, in identity order.
    public func allServices() -> [(identity: IndexIdentity, service: IndexService)] {
        identities().flatMap { identity in services(identityId: identity.id).map { (identity, $0) } }
    }

    // MARK: passkey events (from the AutoFill extension, for the app)

    private let eventsLock = NSLock()

    /// Queued until the identity is next open in the app, which writes it into the record.
    public func addPasskeyEvent(_ event: PasskeyEvent) throws {
        eventsLock.lock()
        defer { eventsLock.unlock() }
        try putIndex("passkeyEvents", JSONEncoder().encode(passkeyEventsUnlocked() + [event]))
    }

    /// Events for these identities, removed from the queue.
    public func takePasskeyEvents(identityIds: [String]) throws -> [PasskeyEvent] {
        eventsLock.lock()
        defer { eventsLock.unlock() }
        let all = passkeyEventsUnlocked()
        let taken = all.filter { identityIds.contains($0.identityId) }
        if !taken.isEmpty { try putIndex("passkeyEvents", JSONEncoder().encode(all.filter { !identityIds.contains($0.identityId) })) }
        return taken
    }

    public func passkeyEvents() -> [PasskeyEvent] {
        eventsLock.lock()
        defer { eventsLock.unlock() }
        return passkeyEventsUnlocked()
    }

    private func passkeyEventsUnlocked() -> [PasskeyEvent] {
        guard let data = getIndex("passkeyEvents") else { return [] }
        return (try? JSONDecoder().decode([PasskeyEvent].self, from: data)) ?? []
    }

    /// Passkeys for a site: the app's index plus ones created here it hasn't filed yet.
    public func passkeys(rpId: String) -> [(identity: IndexIdentity, passkey: IndexPasskey)] {
        let rp = Passkey.normRpId(rpId)
        var seen = Set<String>()
        var out: [(identity: IndexIdentity, passkey: IndexPasskey)] = []
        for (identity, service) in allServices() {
            for p in service.passkeys where Passkey.normRpId(p.rpId) == rp && seen.insert(p.credentialId).inserted { out.append((identity, p)) }
        }
        for event in passkeyEvents() {
            guard let p = event.passkey, Passkey.normRpId(p.rpId) == rp, let identity = identity(event.identityId), seen.insert(p.credentialId).inserted else { continue }
            out.append((identity, p))
        }
        return out
    }

    private func putIndex(_ account: String, _ data: Data) throws {
        let query = base(Self.indexService, account)
        let update: [CFString: Any] = [kSecValueData: data]
        var status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound {
            var add = query
            add[kSecValueData] = data
            add[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            status = SecItemAdd(add as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw LockError("Couldn’t save the autofill index (\(status)).") }
    }

    private func getIndex(_ account: String) -> Data? {
        var query = base(Self.indexService, account)
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    // MARK: helpers

    private func base(_ service: String, _ account: String) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account]
    }

    private func accessControl(_ accessible: CFString, _ flags: SecAccessControlCreateFlags) throws -> SecAccessControl {
        var error: Unmanaged<CFError>?
        guard let ac = SecAccessControlCreateWithFlags(nil, accessible, flags, &error) else {
            throw LockError("This device can’t create that lock: \(error?.takeRetainedValue().localizedDescription ?? "unknown error")")
        }
        return ac
    }

    /// A context carrying the PIN as the item's application password, so the
    /// keychain never shows its own password sheet.
    private func pinContext(_ pin: String) -> LAContext {
        let context = LAContext()
        _ = context.setCredential(Data(pin.utf8), type: .applicationPassword)
        return context
    }

    private func decode(_ data: Data?) throws -> Secret {
        guard let data,
              let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let i = object["I"] as? String, let I = Data(base64Encoded: i),
              let master = object["master"] as? String
        else { throw LockError("This device’s saved unlock is damaged. Use the master password.") }
        return Secret(I: I, master: master)
    }
}
