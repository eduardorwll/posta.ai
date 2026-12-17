package expo.modules.cookiebridge

import android.net.Uri
import android.webkit.CookieManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CookieBridgeModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CookieBridge")

    AsyncFunction("getCookiesForUrls") { urls: List<String> ->
      val manager = CookieManager.getInstance()
      manager.flush()

      val deduped = LinkedHashMap<String, Map<String, Any>>()
      for (rawUrl in urls) {
        val parsed = runCatching { Uri.parse(rawUrl) }.getOrNull() ?: continue
        if (parsed.scheme?.lowercase() != "https") continue
        val host = parsed.host?.lowercase()?.trim() ?: continue
        if (host.isEmpty()) continue

        val rawCookieHeader = manager.getCookie(rawUrl) ?: continue
        for (part in rawCookieHeader.split(";")) {
          val trimmed = part.trim()
          if (trimmed.isEmpty()) continue
          val eqIdx = trimmed.indexOf('=')
          if (eqIdx <= 0) continue

          val name = trimmed.substring(0, eqIdx).trim()
          val value = trimmed.substring(eqIdx + 1)
          if (name.isEmpty() || value.trim().isEmpty()) continue

          deduped["$name|$host"] = mapOf(
            "name" to name,
            "value" to value,
            "domain" to host,
            "path" to "/",
            "secure" to true
          )
        }
      }

      deduped.values.toList()
    }

    AsyncFunction("clearCookiesForUrls") { urls: List<String> ->
      val manager = CookieManager.getInstance()
      manager.flush()

      for (rawUrl in urls) {
        val parsed = runCatching { Uri.parse(rawUrl) }.getOrNull() ?: continue
        if (parsed.scheme?.lowercase() != "https") continue
        val host = parsed.host?.lowercase()?.trim() ?: continue
        val rawCookieHeader = manager.getCookie(rawUrl) ?: continue

        for (part in rawCookieHeader.split(";")) {
          val trimmed = part.trim()
          val eqIdx = trimmed.indexOf('=')
          if (eqIdx <= 0) continue
          val name = trimmed.substring(0, eqIdx).trim()
          if (name.isEmpty()) continue
          manager.setCookie(rawUrl, "$name=; Max-Age=0; Path=/; Secure")
          manager.setCookie(rawUrl, "$name=; Max-Age=0; Path=/; Domain=.$host; Secure")
          manager.setCookie(rawUrl, "$name=; Max-Age=0; Path=/")
        }
      }

      manager.flush()
      true
    }

    AsyncFunction("clearAllCookies") { promise: Promise ->
      val manager = CookieManager.getInstance()
      manager.removeAllCookies { _ ->
        manager.flush()
        promise.resolve(true)
      }
    }
  }
}
