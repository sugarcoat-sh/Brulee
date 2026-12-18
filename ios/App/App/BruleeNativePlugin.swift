import AuthenticationServices
import Capacitor
import Foundation
import BruleeCore
import BruleeVault
import UIKit

/**
 * The iOS side of src/lib/native.ts. Locks and the autofill index live in the
 * shared keychain (BruleeVault.SecretStore) so the AutoFill extension can
 * use them; every index change also refreshes the QuickType suggestions.
 * Registered by MainViewController.
 */
@objc(BruleeNativePlugin)
public class BruleeNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BruleeNativePlugin"
    public let jsName = "BruleeNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "capabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "storeSecret", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loadSecrets", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeSecret", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setIdentities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setServices", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAutofillSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "takePasskeyEvents", returnType: CAPPluginReturnPromise),
    ]

    private let store = SecretStore.shared
    /// Keychain reads can block on Face ID; never on the main thread.
    private let worker = DispatchQueue(label: "online.brulee.native", qos: .userInitiated)

    @objc func capabilities(_ call: CAPPluginCall) {
        let biometric = SecretStore.biometricsAvailable
        AutofillIdentities.isEnabled { enabled in
            call.resolve(["platform": "ios", "biometric": biometric, "autofill": true, "autofillEnabled": enabled])
        }
    }

    @objc func storeSecret(_ call: CAPPluginCall) {
        guard let id = call.getString("identityId"),
              let kind = call.getString("kind").flatMap(SecretStore.Kind.init(rawValue:)),
              let I = call.getString("I").flatMap({ Data(base64Encoded: $0) }),
              let master = call.getString("master")
        else { return call.reject("Missing arguments") }
        let pin = call.getString("pin")
        worker.async { [store] in
            do {
                try store.store(identityId: id, kind: kind, secret: .init(I: I, master: master), pin: pin)
                call.resolve()
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func loadSecrets(_ call: CAPPluginCall) {
        let ids = (call.options["identityIds"] as? [Any])?.compactMap { $0 as? String } ?? []
        let pin = call.getString("pin")
        let reason = call.getString("reason") ?? "Unlock Brulee"
        worker.async { [store] in
            do {
                let secrets = try store.load(identityIds: ids, pin: pin, reason: reason)
                var out: [String: Any] = [:]
                for (id, s) in secrets { out[id] = ["I": s.I.base64EncodedString(), "master": s.master] }
                call.resolve(["secrets": out])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func removeSecret(_ call: CAPPluginCall) {
        if let id = call.getString("identityId") {
            store.remove(identityId: id)
            AutofillIdentities.sync(store: store)
        }
        call.resolve()
    }

    @objc func setIdentities(_ call: CAPPluginCall) {
        do {
            try store.setIdentities(decode([IndexIdentity].self, call.options["identities"]))
            AutofillIdentities.sync(store: store)
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func setServices(_ call: CAPPluginCall) {
        guard let id = call.getString("identityId") else { return call.reject("Missing identityId") }
        do {
            try store.setServices(identityId: id, decode([IndexService].self, call.options["services"]))
            AutofillIdentities.sync(store: store)
            call.resolve()
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    /// Passkeys the AutoFill extension created or used since; returned once, then dropped.
    @objc func takePasskeyEvents(_ call: CAPPluginCall) {
        let ids = (call.options["identityIds"] as? [String]) ?? []
        do {
            let events = try store.takePasskeyEvents(identityIds: ids)
            let json = try JSONSerialization.jsonObject(with: JSONEncoder().encode(events))
            call.resolve(["events": json])
        } catch {
            call.reject(error.localizedDescription)
        }
    }

    @objc func openAutofillSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if #available(iOS 18.0, *) {
                // The system sheet: "Allow Brulee to fill passwords?"
                ASSettingsHelper.requestToTurnOnCredentialProviderExtension { _ in call.resolve() }
            } else if #available(iOS 17.0, *) {
                ASSettingsHelper.openCredentialProviderAppSettings { _ in call.resolve() }
            } else {
                if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                call.resolve()
            }
        }
    }

    private func decode<T: Decodable>(_ type: T.Type, _ value: Any?) throws -> T {
        let data = try JSONSerialization.data(withJSONObject: value ?? [])
        return try JSONDecoder().decode(type, from: data)
    }
}
