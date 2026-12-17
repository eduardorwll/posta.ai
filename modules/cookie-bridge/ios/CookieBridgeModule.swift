import ExpoModulesCore
import Foundation
import WebKit

private func domainMatchesAllowedSuffix(_ rawDomain: String, allowedSuffixes: [String]) -> Bool {
  var host = rawDomain.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  while host.hasPrefix(".") {
    host.removeFirst()
  }
  if host.isEmpty || host.contains(":") || host.contains("/") {
    return false
  }
  return allowedSuffixes.contains { rawSuffix in
    var suffix = rawSuffix.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    while suffix.hasPrefix(".") {
      suffix.removeFirst()
    }
    if suffix.isEmpty { return false }
    return host == suffix || host.hasSuffix(".\(suffix)")
  }
}

public class CookieBridgeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CookieBridge")

    AsyncFunction("getCookiesForDomains") { (allowedSuffixes: [String], promise: Promise) in
      let store = WKWebsiteDataStore.default().httpCookieStore
      store.getAllCookies { cookies in
        let filtered: [[String: Any]] = cookies.compactMap { cookie in
          guard domainMatchesAllowedSuffix(cookie.domain, allowedSuffixes: allowedSuffixes) else {
            return nil
          }
          var entry: [String: Any] = [
            "name": cookie.name,
            "value": cookie.value,
            "domain": cookie.domain,
            "path": cookie.path,
            "httpOnly": cookie.isHTTPOnly,
            "secure": cookie.isSecure
          ]
          if let expiresDate = cookie.expiresDate {
            entry["expires"] = expiresDate.timeIntervalSince1970
          }
          if #available(iOS 13.0, *), let sameSite = cookie.sameSitePolicy {
            if sameSite == .strict {
              entry["sameSite"] = "Strict"
            } else if sameSite == .lax {
              entry["sameSite"] = "Lax"
            }
          }
          return entry
        }
        promise.resolve(filtered)
      }
    }.runOnQueue(.main)

    AsyncFunction("clearCookiesForDomains") { (allowedSuffixes: [String], promise: Promise) in
      let store = WKWebsiteDataStore.default().httpCookieStore
      store.getAllCookies { cookies in
        let targets = cookies.filter {
          domainMatchesAllowedSuffix($0.domain, allowedSuffixes: allowedSuffixes)
        }
        let group = DispatchGroup()
        for cookie in targets {
          group.enter()
          store.delete(cookie) {
            group.leave()
          }
        }
        group.notify(queue: .main) {
          promise.resolve(true)
        }
      }
    }.runOnQueue(.main)

    AsyncFunction("clearAllCookies") { (promise: Promise) in
      let store = WKWebsiteDataStore.default().httpCookieStore
      store.getAllCookies { cookies in
        let group = DispatchGroup()
        for cookie in cookies {
          group.enter()
          store.delete(cookie) {
            group.leave()
          }
        }
        group.notify(queue: .main) {
          promise.resolve(true)
        }
      }
    }.runOnQueue(.main)
  }
}
