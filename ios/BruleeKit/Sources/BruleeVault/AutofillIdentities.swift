import AuthenticationServices
import Foundation
import BruleeCore

/**
 * The QuickType-bar suggestions: one ASPasswordCredentialIdentity per
 * (service, username) with a web domain, and (iOS 17+) one
 * ASPasskeyCredentialIdentity per passkey. iOS shows them above the keyboard;
 * picking one calls the extension with its recordIdentifier.
 */
public enum AutofillIdentities {
    /// identityId, serviceId and username, joined by newlines (none can contain one).
    public struct Record: Equatable, Sendable {
        public var identityId: String
        public var serviceId: String
        public var username: String

        public init(identityId: String, serviceId: String, username: String) {
            self.identityId = identityId
            self.serviceId = serviceId
            self.username = username
        }

        public init?(_ recordIdentifier: String?) {
            guard let parts = recordIdentifier?.components(separatedBy: "\n"), parts.count == 3, parts[0] != "passkey" else { return nil }
            self.init(identityId: parts[0], serviceId: parts[1], username: parts[2])
        }

        public var identifier: String { [identityId, serviceId, username].joined(separator: "\n") }
    }

    /// A passkey's recordIdentifier: "passkey", identityId and credential ID, joined by newlines.
    public struct PasskeyRecord: Equatable, Sendable {
        public var identityId: String
        public var credentialId: String

        public init(identityId: String, credentialId: String) {
            self.identityId = identityId
            self.credentialId = credentialId
        }

        public init?(_ recordIdentifier: String?) {
            guard let parts = recordIdentifier?.components(separatedBy: "\n"), parts.count == 3, parts[0] == "passkey" else { return nil }
            self.init(identityId: parts[1], credentialId: parts[2])
        }

        public var identifier: String { ["passkey", identityId, credentialId].joined(separator: "\n") }
    }

    /// Rebuilds the system's list from the index. Cheap; called after every index change.
    public static func sync(store: SecretStore = .shared) {
        let entries = store.allServices()
        ASCredentialIdentityStore.shared.getState { state in
            guard state.isEnabled else { return }
            var identities: [ASPasswordCredentialIdentity] = []
            for (identity, service) in entries {
                let domain = ServiceMatcher.host(service.domain)
                guard domain.contains(".") else { continue }
                for username in service.usernames where !username.isEmpty {
                    let record = Record(identityId: identity.id, serviceId: service.id, username: username)
                    identities.append(ASPasswordCredentialIdentity(
                        serviceIdentifier: ASCredentialServiceIdentifier(identifier: domain, type: .domain),
                        user: username,
                        recordIdentifier: record.identifier))
                }
            }
            guard #available(iOS 17.0, *) else {
                ASCredentialIdentityStore.shared.replaceCredentialIdentities(with: identities) { _, _ in }
                return
            }
            // iOS 17+: passkeys too, so sites' passkey sign-in offers them directly.
            var all: [any ASCredentialIdentity] = identities
            var seen = Set<String>()
            let passkeys = entries.flatMap { identity, service in service.passkeys.map { (identity, $0) } }
                + store.passkeyEvents().compactMap { e in e.passkey.flatMap { p in store.identity(e.identityId).map { ($0, p) } } }
            for (identity, p) in passkeys where seen.insert(p.credentialId).inserted {
                guard let credentialId = Passkey.fromBase64url(p.credentialId), let userHandle = Passkey.fromBase64url(p.userHandle) else { continue }
                all.append(ASPasskeyCredentialIdentity(relyingPartyIdentifier: p.rpId, userName: p.username,
                                                       credentialID: credentialId, userHandle: userHandle,
                                                       recordIdentifier: PasskeyRecord(identityId: identity.id, credentialId: p.credentialId).identifier))
            }
            ASCredentialIdentityStore.shared.replaceCredentialIdentities(all) { _, _ in }
        }
    }

    /// Whether Brulee is turned on in Settings → Passwords → Password Options.
    public static func isEnabled(_ done: @escaping (Bool) -> Void) {
        ASCredentialIdentityStore.shared.getState { done($0.isEnabled) }
    }
}
