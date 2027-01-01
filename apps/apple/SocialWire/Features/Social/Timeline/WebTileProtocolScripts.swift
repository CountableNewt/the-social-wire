import CoreGraphics
import Foundation

/// Static DASL Web Tiles runtime policies and native protocol modules (`tp-size`, `tp-link`)
/// served by `WebTileSchemeHandler` inside isolated `WKWebView` instances.
enum WebTileProtocolScripts {
    static let minTileDimension: CGFloat = 48
    static let defaultMinHeight: CGFloat = 160
    static let defaultMaxHeight: CGFloat = 720
    static let defaultHeight: CGFloat = 360

    static let sizeMessageHandlerName = "tswTileSize"
    static let linkMessageHandlerName = "tswTileLink"

    static func initialHeight(for metadata: WebTileSocialMetadata) -> CGFloat {
        let requested = CGFloat(metadata.sizing?.height ?? Int(defaultHeight))
        return clampHeight(requested, sizing: metadata.sizing)
    }

    static func clampHeight(_ requested: CGFloat, sizing: WebTileSizing?) -> CGFloat {
        let manifestMin = sizing?.minHeight.map(CGFloat.init) ?? minTileDimension
        let manifestMax = sizing?.maxHeight.map(CGFloat.init) ?? defaultMaxHeight
        let lower = max(minTileDimension, min(defaultMaxHeight, manifestMin))
        let upper = max(lower, min(defaultMaxHeight, manifestMax))
        return min(upper, max(lower, requested))
    }

    static func contentSecurityPolicy(additional: String? = nil) -> String {
        let base = [
            "default-src 'self' blob: data:",
            "script-src 'self' blob: data: 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'",
            "style-src 'self' blob: data: 'unsafe-inline'",
            "connect-src 'self' blob: data:",
            "frame-src 'self' blob: data:",
            "form-action 'self'",
            "manifest-src 'none'",
            "object-src 'none'",
            "base-uri 'self'",
        ].joined(separator: "; ")
        if let additional, !additional.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return "\(base); \(additional)"
        }
        return base
    }

    /// Engine-level WebKit content blocking rules denying all external network egress
    /// (http/https/ws/wss) so tiles cannot contact the internet even via preconnect or subresources.
    static let blockExternalNetworkRuleListJSON = """
    [
      {
        "trigger": { "url-filter": "^https?://" },
        "action": { "type": "block" }
      },
      {
        "trigger": { "url-filter": "^wss?://" },
        "action": { "type": "block" }
      }
    ]
    """

    /// `/.well-known/web-tiles/size.js` implementing DASL `tp-size`.
    static let sizeProtocolModule = """
    const listeners = new Set();
    const pending = new Map();
    let seq = 0;

    window.__tswTileSizeNotify = (detail) => {
      if (detail && detail.id && pending.has(detail.id)) {
        const resolve = pending.get(detail.id);
        pending.delete(detail.id);
        resolve(detail.size);
      }
      if (detail && detail.size) {
        for (const fn of listeners) {
          try { fn(detail.size); } catch {}
        }
      }
    };

    export function requestSize(want) {
      const id = String(++seq);
      const width = typeof want?.width === 'number' && Number.isFinite(want.width) ? Math.round(want.width) : undefined;
      const height = typeof want?.height === 'number' && Number.isFinite(want.height) ? Math.round(want.height) : undefined;
      return new Promise((resolve) => {
        pending.set(id, resolve);
        try {
          window.webkit?.messageHandlers?.tswTileSize?.postMessage({ action: 'request', id, width, height });
        } catch {
          pending.delete(id);
          resolve({ width: window.innerWidth, height: window.innerHeight, limits: {} });
        }
      });
    }

    export function addSizeHandler(fn) {
      if (typeof fn === 'function') listeners.add(fn);
    }

    export function removeSizeHandler(fn) {
      listeners.delete(fn);
    }

    export function listen() {
      try {
        window.webkit?.messageHandlers?.tswTileSize?.postMessage({ action: 'listen' });
      } catch {}
    }

    export function fitContent() {
      const measure = () => {
        const doc = document.documentElement;
        const body = document.body;
        const height = Math.max(
          body ? body.scrollHeight : 0,
          doc ? doc.scrollHeight : 0
        );
        if (height > 0) void requestSize({ height });
      };
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
      if (ro && document.documentElement) ro.observe(document.documentElement);
      if (ro && document.body) ro.observe(document.body);
      measure();
      return () => { ro?.disconnect(); };
    }
    """

    /// `/.well-known/web-tiles/link.js` implementing DASL `tp-link`.
    static let linkProtocolModule = """
    const pending = new Map();
    let seq = 0;

    window.__tswTileLinkResolve = (id, opened) => {
      const resolve = pending.get(id);
      if (!resolve) return;
      pending.delete(id);
      resolve({ opened: Boolean(opened) });
    };

    export function openLink(rawUrl) {
      if (typeof rawUrl !== 'string') return Promise.resolve({ opened: false });
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch {
        return Promise.resolve({ opened: false });
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return Promise.resolve({ opened: false });
      }
      if (navigator.userActivation && !navigator.userActivation.isActive) {
        return Promise.resolve({ opened: false });
      }
      const id = String(++seq);
      return new Promise((resolve) => {
        pending.set(id, resolve);
        try {
          window.webkit?.messageHandlers?.tswTileLink?.postMessage({ id, url: parsed.href, activated: true });
        } catch {
          pending.delete(id);
          resolve({ opened: false });
        }
      });
    }
    """

    /// Bootstraps `sizing.fit` when the tile manifest declares height/both auto-fitting.
    static func autoFitBootstrapScript(fit: String?) -> String? {
        guard fit == "height" || fit == "both" else { return nil }
        return """
        (function() {
          const measure = () => {
            const h = Math.max(
              document.body ? document.body.scrollHeight : 0,
              document.documentElement ? document.documentElement.scrollHeight : 0
            );
            if (h > 0) {
              try {
                window.webkit?.messageHandlers?.tswTileSize?.postMessage({ action: 'request', height: Math.round(h) });
              } catch {}
            }
          };
          if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', measure, { once: true });
          } else {
            measure();
          }
          window.addEventListener('load', measure, { once: true });
          if (typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(measure);
            if (document.documentElement) ro.observe(document.documentElement);
          }
        })();
        """
    }
}
