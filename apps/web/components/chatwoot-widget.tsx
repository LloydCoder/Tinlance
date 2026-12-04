"use client";

import { useEffect } from "react";

type ChatwootIdentity = {
  id: string;
  name: string;
  email: string;
  identifierHash: string;
};

declare global {
  interface Window {
    chatwootSettings?: {
      position: "right";
      type: "standard";
      locale: string;
      launcherTitle: string;
    };
    chatwootSDK?: {
      run: (options: { websiteToken: string; baseUrl: string }) => void;
    };
    $chatwoot?: {
      setUser: (identifier: string, attributes: {
        name: string;
        email: string;
        identifier_hash: string;
      }) => void;
    };
  }
}

export function ChatwootWidget() {
  useEffect(() => {
    const configuredBaseUrl = process.env.NEXT_PUBLIC_CHATWOOT_BASE_URL?.trim();
    const websiteToken = process.env.NEXT_PUBLIC_CHATWOOT_WEBSITE_TOKEN?.trim();
    if (!configuredBaseUrl || !websiteToken) return;

    let baseUrl: URL;
    try {
      baseUrl = new URL(configuredBaseUrl);
      if (baseUrl.protocol !== "https:" && baseUrl.hostname !== "localhost") return;
      if (baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) return;
    } catch {
      return;
    }

    const origin = baseUrl.origin;
    const scriptId = "tinlance-chatwoot-sdk";
    window.chatwootSettings = {
      position: "right",
      type: "standard",
      locale: "en",
      launcherTitle: "Chat with Tinlance",
    };

    const onReady = () => {
      void fetch("/api/chatwoot/identity", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { accept: "application/json" },
      }).then(async (response) => {
        if (!response.ok) return;
        const identity = (await response.json()) as ChatwootIdentity;
        if (identity.id && identity.identifierHash && window.$chatwoot) {
          window.$chatwoot.setUser(identity.id, {
            name: identity.name,
            email: identity.email,
            identifier_hash: identity.identifierHash,
          });
        }
      }).catch(() => {
        // Anonymous website visitors can still use the public chat widget.
      });
    };

    window.addEventListener("chatwoot:ready", onReady);
    let script = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = scriptId;
      script.src = `${origin}/packs/js/sdk.js`;
      script.async = true;
      script.defer = true;
      script.onload = () => window.chatwootSDK?.run({ websiteToken, baseUrl: origin });
      document.head.appendChild(script);
    } else if (window.chatwootSDK) {
      window.chatwootSDK.run({ websiteToken, baseUrl: origin });
    }

    return () => {
      window.removeEventListener("chatwoot:ready", onReady);
    };
  }, []);

  return null;
}
