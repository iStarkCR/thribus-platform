import AuthenticationServices
import CryptoKit
import UIKit

/// Login do iPhone, chamado pelo Rust (comando `native_sign_in`) via runtime ObjC.
///
/// `apple`: folha nativa da Apple, devolve `{"token","nonce"}`.
/// `web`: abre o provedor na folha de login do sistema e devolve o link de volta
/// (`thribus://…`), que a própria folha captura, sem registrar o esquema no app.
/// Cancelar devolve texto vazio.
@objc(ThribusSignIn)
public final class ThribusSignIn: NSObject {
  public typealias Done = (NSString?, NSString?) -> Void

  @MainActor private static var current: ThribusSignIn?

  private var done: Done?
  private var nonce = ""
  private var web: ASWebAuthenticationSession?

  @objc(start:url:done:)
  public static func start(_ kind: NSString, url: NSString, done: @escaping Done) {
    let (kind, url) = (kind as String, url as String)
    Task { @MainActor in
      // O sistema só mostra uma folha por vez: a anterior conta como cancelada.
      current?.web?.cancel()
      current?.finish("", nil)
      let flow = ThribusSignIn()
      flow.done = done
      current = flow
      if kind == "apple" { flow.apple() } else { flow.openWeb(url) }
    }
  }

  @MainActor private func apple() {
    var bytes = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
      return finish(nil, "Não consegui iniciar o login da Apple.")
    }
    nonce = Self.hex(bytes)
    let request = ASAuthorizationAppleIDProvider().createRequest()
    request.requestedScopes = [.fullName, .email]
    request.nonce = Self.hex(SHA256.hash(data: Data(nonce.utf8)))
    let controller = ASAuthorizationController(authorizationRequests: [request])
    controller.delegate = self
    controller.presentationContextProvider = self
    controller.performRequests()
  }

  @MainActor private func openWeb(_ url: String) {
    guard let target = URL(string: url) else { return finish(nil, "Endereço de login inválido.") }
    let session = ASWebAuthenticationSession(url: target, callbackURLScheme: "thribus") { [weak self] back, error in
      Task { @MainActor in
        if let back { self?.finish(back.absoluteString, nil) }
        else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin { self?.finish("", nil) }
        else { self?.finish(nil, error?.localizedDescription ?? "O login não terminou.") }
      }
    }
    session.presentationContextProvider = self
    web = session
    if !session.start() { finish(nil, "Não consegui abrir a tela de login.") }
  }

  @MainActor private func finish(_ result: String?, _ error: String?) {
    let done = self.done
    self.done = nil
    if Self.current === self { Self.current = nil }
    done?(result as NSString?, error as NSString?)
  }

  private static func hex<S: Sequence>(_ bytes: S) -> String where S.Element == UInt8 {
    bytes.map { String(format: "%02x", $0) }.joined()
  }

  @MainActor private static func window() -> UIWindow {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let windows = scenes.flatMap(\.windows)
    return windows.first(where: \.isKeyWindow) ?? windows.first ?? UIWindow()
  }
}

extension ThribusSignIn: ASWebAuthenticationPresentationContextProviding, ASAuthorizationControllerPresentationContextProviding {
  public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    MainActor.assumeIsolated { Self.window() }
  }

  public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    MainActor.assumeIsolated { Self.window() }
  }
}

extension ThribusSignIn: ASAuthorizationControllerDelegate {
  public func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
    let credential = authorization.credential as? ASAuthorizationAppleIDCredential
    let token = credential?.identityToken.flatMap { String(data: $0, encoding: .utf8) }
    Task { @MainActor in
      guard let token,
            let json = try? JSONSerialization.data(withJSONObject: ["token": token, "nonce": nonce]) else {
        return finish(nil, "A Apple não devolveu a identificação.")
      }
      finish(String(decoding: json, as: UTF8.self), nil)
    }
  }

  public func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
    Task { @MainActor in
      if (error as? ASAuthorizationError)?.code == .canceled { finish("", nil) }
      else { finish(nil, "O login da Apple não terminou (código \((error as NSError).code)). Confira se há uma Conta Apple nos Ajustes do iPhone.") }
    }
  }
}
