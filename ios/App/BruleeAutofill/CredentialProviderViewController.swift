import AuthenticationServices
import BruleeCore
import BruleeVault
import UIKit

/**
 * Brulee's AutoFill extension. Lists the services that match the site
 * (plus search over everything) and fills the chosen one, and (iOS 17+)
 * saves and signs in with passkeys, following the identity's lock:
 *  - none       straight away, even from the QuickType bar;
 *  - biometric  Face ID / Touch ID;
 *  - pin        the identity's PIN (checked by the keychain itself);
 *  - master     the master password, checked against the identity's keyCheck.
 * Passwords and passkey keys are derived here and never stored. Passkeys
 * created or used here are queued for the app, which files them into the
 * identity's record.
 *
 * iOS builds clientDataJSON itself and hands over only its hash; it also
 * checks the site or app (associated domains) before asking Brulee.
 */
final class CredentialProviderViewController: ASCredentialProviderViewController, UITableViewDataSource, UITableViewDelegate, UISearchBarDelegate {
    private struct Entry {
        let identity: IndexIdentity
        let service: IndexService
        let username: String

        var title: String { username.isEmpty ? service.name : username }
        var subtitle: String { "\(service.name) · \(identity.name)" }
    }

    private struct PasskeyEntry {
        let identity: IndexIdentity
        let passkey: IndexPasskey
    }

    private enum Row {
        case password(Entry)
        case passkey(PasskeyEntry)
    }

    /// A passkey sign-in or registration in progress.
    private struct PasskeyRequest {
        let rpId: String
        let clientDataHash: Data
        /// Sign-in: the site's allowed credential IDs (empty: any).
        var allowed: [Data] = []
    }

    private let store = SecretStore.shared
    private let worker = DispatchQueue(label: "online.brulee.autofill", qos: .userInitiated)

    private var all: [Entry] = []
    private var pageHost = ""
    private var query = ""
    private var suggested: [Entry] = []
    private var others: [Entry] = []
    private var passkeys: [PasskeyEntry] = []
    private var passkeyRequest: PasskeyRequest?
    private var sections: [(title: String?, rows: [Row])] = []

    private let table = UITableView(frame: .zero, style: .insetGrouped)
    private let search = UISearchBar()
    private let empty = UILabel()
    private let spinner = UIActivityIndicatorView(style: .large)

    // MARK: layout

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemGroupedBackground

        let title = UILabel()
        title.text = "Brulee"
        title.font = .preferredFont(forTextStyle: .headline)
        let cancel = UIButton(type: .system)
        cancel.setTitle("Cancel", for: .normal)
        cancel.titleLabel?.font = .preferredFont(forTextStyle: .body)
        cancel.addTarget(self, action: #selector(cancelTapped), for: .touchUpInside)

        search.placeholder = "Search services"
        search.searchBarStyle = .minimal
        search.autocapitalizationType = .none
        search.delegate = self

        table.dataSource = self
        table.delegate = self
        table.keyboardDismissMode = .onDrag

        empty.numberOfLines = 0
        empty.textAlignment = .center
        empty.textColor = .secondaryLabel
        empty.font = .preferredFont(forTextStyle: .body)
        empty.isHidden = true

        spinner.hidesWhenStopped = true

        for v in [title, cancel, search, table, empty, spinner] as [UIView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(v)
        }
        let g = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            title.topAnchor.constraint(equalTo: g.topAnchor, constant: 14),
            title.centerXAnchor.constraint(equalTo: g.centerXAnchor),
            cancel.centerYAnchor.constraint(equalTo: title.centerYAnchor),
            cancel.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 16),
            search.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 8),
            search.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 8),
            search.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -8),
            table.topAnchor.constraint(equalTo: search.bottomAnchor),
            table.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            table.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            table.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            empty.centerYAnchor.constraint(equalTo: g.centerYAnchor),
            empty.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 32),
            empty.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -32),
            spinner.centerXAnchor.constraint(equalTo: g.centerXAnchor),
            spinner.centerYAnchor.constraint(equalTo: g.centerYAnchor),
        ])
    }

    // MARK: AutoFill entry points (passwords)

    /// The list (keyboard "Passwords" key, or a site with no QuickType match).
    override func prepareCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier]) {
        pageHost = serviceIdentifiers.first.map { ServiceMatcher.host($0.identifier) } ?? ""
        loadEntries()
    }

    /// A QuickType suggestion, before any UI: only identities with no lock fill here.
    override func provideCredentialWithoutUserInteraction(for credentialIdentity: ASPasswordCredentialIdentity) {
        guard let entry = entry(for: credentialIdentity) else { return cancel(.credentialIdentityNotFound) }
        guard store.kind(of: entry.identity.id) == SecretStore.Kind.none else { return cancel(.userInteractionRequired) }
        worker.async { [store] in
            do {
                let secret = try store.load(identityId: entry.identity.id, pin: nil, reason: "")
                let password = try entry.service.password(I: secret.I, master: secret.master)
                DispatchQueue.main.async { self.complete(entry, password) }
            } catch {
                DispatchQueue.main.async { self.cancel(.userInteractionRequired) }
            }
        }
    }

    /// A QuickType suggestion whose identity is locked: unlock it, then fill.
    override func prepareInterfaceToProvideCredential(for credentialIdentity: ASPasswordCredentialIdentity) {
        pageHost = ServiceMatcher.host(credentialIdentity.serviceIdentifier.identifier)
        loadEntries()
        if let entry = entry(for: credentialIdentity) { fill(entry) }
    }

    // MARK: AutoFill entry points (iOS 17+: passwords and passkeys)

    /// The list for a site that may also want a passkey.
    @available(iOS 17.0, *)
    override func prepareCredentialList(for serviceIdentifiers: [ASCredentialServiceIdentifier], requestParameters: ASPasskeyCredentialRequestParameters) {
        passkeyRequest = PasskeyRequest(rpId: requestParameters.relyingPartyIdentifier, clientDataHash: requestParameters.clientDataHash,
                                        allowed: requestParameters.allowedCredentials)
        pageHost = ServiceMatcher.host(serviceIdentifiers.first?.identifier ?? requestParameters.relyingPartyIdentifier)
        loadEntries()
    }

    @available(iOS 17.0, *)
    override func provideCredentialWithoutUserInteraction(for credentialRequest: any ASCredentialRequest) {
        if let password = credentialRequest.credentialIdentity as? ASPasswordCredentialIdentity {
            return provideCredentialWithoutUserInteraction(for: password)
        }
        guard let request = credentialRequest as? ASPasskeyCredentialRequest,
              let entry = passkeyEntry(for: request) else { return cancel(.credentialIdentityNotFound) }
        guard store.kind(of: entry.identity.id) == SecretStore.Kind.none else { return cancel(.userInteractionRequired) }
        let context = PasskeyRequest(rpId: entry.passkey.rpId, clientDataHash: request.clientDataHash)
        worker.async { [store] in
            do {
                let secret = try store.load(identityId: entry.identity.id, pin: nil, reason: "")
                try self.signAssertion(entry, context, secret)
            } catch {
                DispatchQueue.main.async { self.cancel(.userInteractionRequired) }
            }
        }
    }

    @available(iOS 17.0, *)
    override func prepareInterfaceToProvideCredential(for credentialRequest: any ASCredentialRequest) {
        if let password = credentialRequest.credentialIdentity as? ASPasswordCredentialIdentity {
            return prepareInterfaceToProvideCredential(for: password)
        }
        guard let request = credentialRequest as? ASPasskeyCredentialRequest, let entry = passkeyEntry(for: request) else {
            return cancel(.credentialIdentityNotFound)
        }
        signIn(entry, PasskeyRequest(rpId: entry.passkey.rpId, clientDataHash: request.clientDataHash))
    }

    /// A site asks to save a new passkey: choose the identity, unlock it, derive.
    @available(iOS 17.0, *)
    override func prepareInterface(forPasskeyRegistration registrationRequest: any ASCredentialRequest) {
        guard let request = registrationRequest as? ASPasskeyCredentialRequest,
              let identity = request.credentialIdentity as? ASPasskeyCredentialIdentity else { return cancel(.failed) }
        let algorithms = request.supportedAlgorithms
        guard algorithms.isEmpty || algorithms.contains(ASCOSEAlgorithmIdentifier.ES256) else { return cancel(.failed) }
        let context = PasskeyRequest(rpId: Passkey.normRpId(identity.relyingPartyIdentifier), clientDataHash: request.clientDataHash)
        var excluded: [Data] = []
        if #available(iOS 18.0, *) { excluded = request.excludedCredentials?.map(\.credentialID) ?? [] }
        let identities = store.identities()
        guard !identities.isEmpty else {
            return alert("Open Brulee and add an identity first.", title: "No identities") { self.cancel(.failed) }
        }
        let save: (IndexIdentity) -> Void = { chosen in
            self.unlock(chosen, reason: "Save a passkey for \(context.rpId)") { secret in
                try self.register(chosen, identity, context, excluded, secret)
            }
        }
        if identities.count == 1 { return save(identities[0]) }
        let sheet = UIAlertController(title: "Save passkey for \(context.rpId)",
                                      message: "\(identity.userName). Choose the identity it belongs to.", preferredStyle: .actionSheet)
        for chosen in identities {
            sheet.addAction(UIAlertAction(title: chosen.name, style: .default) { _ in save(chosen) })
        }
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in self.cancel(.userCanceled) })
        sheet.popoverPresentationController?.sourceView = view
        present(sheet, animated: true)
    }

    // MARK: data

    private func loadEntries() {
        all = store.allServices().flatMap { pair in
            // Passkey-only services have nothing to fill.
            pair.service.usernames.map { Entry(identity: pair.identity, service: pair.service, username: $0) }
        }
        if let request = passkeyRequest {
            let allowed = Set(request.allowed.map(Passkey.base64url))
            passkeys = store.passkeys(rpId: request.rpId)
                .filter { allowed.isEmpty || allowed.contains($0.passkey.credentialId) }
                .map { PasskeyEntry(identity: $0.identity, passkey: $0.passkey) }
        }
        filter()
    }

    private func entry(for identity: ASPasswordCredentialIdentity) -> Entry? {
        guard let record = AutofillIdentities.Record(identity.recordIdentifier),
              let id = store.identity(record.identityId),
              let service = store.services(identityId: id.id).first(where: { $0.id == record.serviceId })
        else { return nil }
        return Entry(identity: id, service: service, username: record.username)
    }

    @available(iOS 17.0, *)
    private func passkeyEntry(for request: ASPasskeyCredentialRequest) -> PasskeyEntry? {
        guard let identity = request.credentialIdentity as? ASPasskeyCredentialIdentity,
              let record = AutofillIdentities.PasskeyRecord(identity.recordIdentifier),
              let owner = store.identity(record.identityId),
              let match = store.passkeys(rpId: identity.relyingPartyIdentifier).first(where: { $0.passkey.credentialId == record.credentialId })
        else { return nil }
        return PasskeyEntry(identity: owner, passkey: match.passkey)
    }

    private func filter() {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        let visible = q.isEmpty ? all : all.filter {
            [$0.service.name, $0.service.domain, $0.username, $0.identity.name].contains { $0.lowercased().contains(q) }
        }
        let keys = q.isEmpty ? passkeys : passkeys.filter {
            [$0.passkey.username, $0.passkey.displayName ?? "", $0.identity.name].contains { $0.lowercased().contains(q) }
        }
        suggested = pageHost.isEmpty ? [] : visible.filter { ServiceMatcher.matches($0.service, pageHost: pageHost) }
        others = visible.filter { e in !suggested.contains { $0.service.id == e.service.id && $0.identity.id == e.identity.id && $0.username == e.username } }
        sections = []
        if !keys.isEmpty { sections.append(("Passkeys for \(passkeyRequest?.rpId ?? pageHost)", keys.map(Row.passkey))) }
        if !suggested.isEmpty { sections.append(("For \(pageHost)", suggested.map(Row.password))) }
        if !others.isEmpty { sections.append((sections.isEmpty ? nil : "All passwords", others.map(Row.password))) }
        if all.isEmpty && passkeys.isEmpty {
            empty.text = "Open Brulee and add an identity first. Its passwords show up here."
        } else if sections.isEmpty {
            empty.text = "No services match “\(query)”."
        }
        empty.isHidden = !sections.isEmpty
        table.reloadData()
    }

    func numberOfSections(in tableView: UITableView) -> Int {
        sections.count
    }

    func tableView(_ tableView: UITableView, titleForHeaderInSection index: Int) -> String? {
        sections[index].title
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection index: Int) -> Int {
        sections[index].rows.count
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "entry") ?? UITableViewCell(style: .subtitle, reuseIdentifier: "entry")
        let identity: IndexIdentity
        switch sections[indexPath.section].rows[indexPath.row] {
        case .password(let entry):
            identity = entry.identity
            cell.textLabel?.text = entry.title
            cell.detailTextLabel?.text = entry.subtitle
            cell.imageView?.image = nil
        case .passkey(let entry):
            identity = entry.identity
            cell.textLabel?.text = entry.passkey.displayName.map { "\($0) (\(entry.passkey.username))" } ?? entry.passkey.username
            cell.detailTextLabel?.text = "Passkey · \(entry.identity.name)"
            cell.imageView?.image = UIImage(systemName: "person.badge.key.fill")
        }
        cell.detailTextLabel?.textColor = .secondaryLabel
        let symbol = ["pin": "lock.fill", "biometric": "faceid", "master": "key.fill"][identity.lock]
        cell.accessoryView = symbol.map {
            let image = UIImageView(image: UIImage(systemName: $0))
            image.tintColor = .tertiaryLabel
            return image
        }
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        search.resignFirstResponder()
        switch sections[indexPath.section].rows[indexPath.row] {
        case .password(let entry): fill(entry)
        case .passkey(let entry): if let request = passkeyRequest { signIn(entry, request) }
        }
    }

    func searchBar(_ searchBar: UISearchBar, textDidChange searchText: String) {
        query = searchText
        filter()
    }

    // MARK: unlock

    /// Opens the identity the way it's locked, then runs `then` on the worker queue.
    private func unlock(_ identity: IndexIdentity, reason: String, then: @escaping (SecretStore.Secret) throws -> Void) {
        switch store.kind(of: identity.id) {
        case .none?:
            open(identity, pin: nil, reason: reason, then: then)
        case .biometric?:
            open(identity, pin: nil, reason: reason, fallbackToMaster: true, then: then)
        case .pin?:
            askForPIN(identity, reason: reason, message: nil, then: then)
        case nil:
            askForMaster(identity, message: nil, then: then)
        }
    }

    /// none, biometric and PIN: the keychain opens it.
    private func open(_ identity: IndexIdentity, pin: String?, reason: String, fallbackToMaster: Bool = false,
                      then: @escaping (SecretStore.Secret) throws -> Void) {
        busy(true)
        worker.async { [store] in
            let secret: SecretStore.Secret
            do {
                secret = try store.load(identityId: identity.id, pin: pin, reason: reason)
            } catch {
                DispatchQueue.main.async {
                    self.busy(false)
                    let message = error.localizedDescription
                    if pin != nil { self.askForPIN(identity, reason: reason, message: message, then: then) }
                    else if fallbackToMaster { self.askForMaster(identity, message: message, then: then) }
                    else { self.alert(message) }
                }
                return
            }
            self.run(then, secret)
        }
    }

    private func askForPIN(_ identity: IndexIdentity, reason: String, message: String?, then: @escaping (SecretStore.Secret) throws -> Void) {
        prompt(title: "Unlock \(identity.name)", message: message ?? "Enter this identity’s PIN.", placeholder: "PIN", numeric: true,
               alternative: ("Use master password", { self.askForMaster(identity, message: nil, then: then) })) { pin in
            self.open(identity, pin: pin, reason: reason, then: then)
        }
    }

    /// Master lock (or a fallback): derive I here, check it against keyCheck.
    private func askForMaster(_ identity: IndexIdentity, message: String?, then: @escaping (SecretStore.Secret) throws -> Void) {
        prompt(title: "Unlock \(identity.name)", message: message ?? "Enter the master password for \(identity.username).",
               placeholder: "Master password", numeric: false, alternative: nil) { master in
            self.busy(true)
            self.worker.async {
                do {
                    let I = try Derive.deriveI(master: master)
                    guard Derive.keyCheck(I: I, username: identity.username) == identity.keyCheck else {
                        DispatchQueue.main.async {
                            self.busy(false)
                            self.askForMaster(identity, message: "That isn’t this identity’s master password.", then: then)
                        }
                        return
                    }
                    self.run(then, SecretStore.Secret(I: I, master: master))
                } catch {
                    DispatchQueue.main.async {
                        self.busy(false)
                        self.alert(error.localizedDescription)
                    }
                }
            }
        }
    }

    private func run(_ then: (SecretStore.Secret) throws -> Void, _ secret: SecretStore.Secret) {
        do {
            try then(secret)
        } catch {
            DispatchQueue.main.async {
                self.busy(false)
                self.alert(error.localizedDescription)
            }
        }
    }

    // MARK: passwords

    private func fill(_ entry: Entry) {
        unlock(entry.identity, reason: "Fill \(entry.service.name)") { secret in
            let password = try entry.service.password(I: secret.I, master: secret.master)
            DispatchQueue.main.async { self.complete(entry, password) }
        }
    }

    private func complete(_ entry: Entry, _ password: String) {
        extensionContext.completeRequest(withSelectedCredential: ASPasswordCredential(user: entry.username, password: password), completionHandler: nil)
    }

    // MARK: passkeys

    private func signIn(_ entry: PasskeyEntry, _ request: PasskeyRequest) {
        unlock(entry.identity, reason: "Sign in to \(request.rpId)") { secret in
            try self.signAssertion(entry, request, secret)
        }
    }

    /// Signs the assertion. Runs on the worker queue.
    private func signAssertion(_ entry: PasskeyEntry, _ request: PasskeyRequest, _ secret: SecretStore.Secret) throws {
        let rpId = Passkey.normRpId(request.rpId)
        guard let credentialId = Passkey.fromBase64url(entry.passkey.credentialId),
              let nonce = Passkey.nonce(of: credentialId),
              Passkey.owns(I: secret.I, username: entry.identity.username, rpId: rpId, credentialId: credentialId)
        else { throw SecretStore.LockError("That passkey isn’t this identity’s.") }
        let key = try Passkey.privateKey(I: secret.I, username: entry.identity.username, rpId: rpId, nonce: nonce)
        let authData = Passkey.authenticatorData(rpId: rpId)
        let signature = try Passkey.sign(key, authData: authData, clientDataHash: request.clientDataHash)
        try? store.addPasskeyEvent(.used(identityId: entry.identity.id, credentialId: entry.passkey.credentialId))
        let credential = ASPasskeyAssertionCredential(
            userHandle: Passkey.fromBase64url(entry.passkey.userHandle) ?? Data(),
            relyingParty: rpId,
            signature: signature,
            clientDataHash: request.clientDataHash,
            authenticatorData: authData,
            credentialID: credentialId)
        DispatchQueue.main.async { self.extensionContext.completeAssertionRequest(using: credential) }
    }

    /// Derives the new passkey and attests it ("none"). Runs on the worker queue.
    @available(iOS 17.0, *)
    private func register(_ owner: IndexIdentity, _ identity: ASPasskeyCredentialIdentity, _ request: PasskeyRequest,
                          _ excluded: [Data], _ secret: SecretStore.Secret) throws {
        let rpId = request.rpId
        if excluded.contains(where: { Passkey.owns(I: secret.I, username: owner.username, rpId: rpId, credentialId: $0) }) {
            DispatchQueue.main.async {
                if #available(iOS 18.0, *) { self.cancel(.matchedExcludedCredential) } else { self.cancel(.failed) }
            }
            return
        }
        let nonce = Passkey.newNonce()
        let credentialId = Passkey.credentialId(I: secret.I, username: owner.username, rpId: rpId, nonce: nonce)
        let key = try Passkey.privateKey(I: secret.I, username: owner.username, rpId: rpId, nonce: nonce)
        let authData = Passkey.authenticatorData(rpId: rpId, credentialId: credentialId, publicKey: Passkey.publicKey(key))
        let passkey = IndexPasskey(credentialId: Passkey.base64url(credentialId), rpId: rpId,
                                   userHandle: Passkey.base64url(identity.userHandle), username: identity.userName)
        try store.addPasskeyEvent(.created(identityId: owner.id, passkey: passkey))
        AutofillIdentities.sync(store: store)
        let credential = ASPasskeyRegistrationCredential(relyingParty: rpId, clientDataHash: request.clientDataHash,
                                                         credentialID: credentialId, attestationObject: Passkey.attestationObject(authData))
        DispatchQueue.main.async { self.extensionContext.completeRegistrationRequest(using: credential) }
    }

    // MARK: endings

    @objc private func cancelTapped() {
        cancel(.userCanceled)
    }

    private func cancel(_ code: ASExtensionError.Code) {
        extensionContext.cancelRequest(withError: NSError(domain: ASExtensionErrorDomain, code: code.rawValue))
    }

    // MARK: UI helpers

    private func busy(_ on: Bool) {
        on ? spinner.startAnimating() : spinner.stopAnimating()
        table.isUserInteractionEnabled = !on
        table.alpha = on ? 0.4 : 1
    }

    private func prompt(title: String, message: String, placeholder: String, numeric: Bool,
                        alternative: (String, () -> Void)?, done: @escaping (String) -> Void) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addTextField {
            $0.placeholder = placeholder
            $0.isSecureTextEntry = true
            $0.keyboardType = numeric ? .numberPad : .default
            $0.textContentType = numeric ? .oneTimeCode : .password
            $0.autocapitalizationType = .none
            $0.autocorrectionType = .no
        }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        if let alternative {
            alert.addAction(UIAlertAction(title: alternative.0, style: .default) { _ in alternative.1() })
        }
        let unlock = UIAlertAction(title: "Unlock", style: .default) { _ in
            let value = alert.textFields?.first?.text ?? ""
            if !value.isEmpty { done(value) }
        }
        alert.addAction(unlock)
        alert.preferredAction = unlock
        present(alert, animated: true)
    }

    private func alert(_ message: String, title: String = "Couldn’t finish", then: (() -> Void)? = nil) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in then?() })
        present(alert, animated: true)
    }
}
