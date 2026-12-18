import Capacitor
import UIKit

/// The storyboard's root (Main.storyboard customClass). Registers the local
/// BruleeNative plugin, which isn't an npm package and so isn't auto-discovered.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(BruleeNativePlugin())
    }
}
