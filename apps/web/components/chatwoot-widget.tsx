"use client";

import { useEffect, useState } from "react";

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
    __tinlanceChatwootRunStarted?: boolean;
    $chatwoot?: {
      setUser: (
        identifier: string,
        attributes: {
          name: string;
          email: string;
          identifier_hash: string;
        },
      ) => void;
      toggle: (state?: "open" | "close") => void;
      reset: () => void;
    };
  }
}

const CHAT_CONSENT_KEY = "tinlance-chatwoot-consent";

export function ChatwootWidget() {
  const [enabled, setEnabled] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      setEnabled(window.sessionStorage.getItem(CHAT_CONSENT_KEY) === "granted");
    } catch {
      // The visitor can still explicitly enable chat for the current page view.
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;

    const configuredBaseUrl =
      process.env.NEXT_PUBLIC_CHATWOOT_BASE_URL?.trim();
    const websiteToken = process.env.NEXT_PUBLIC_CHATWOOT_WEBSITE_TOKEN?.trim();
    if (!configuredBaseUrl || !websiteToken) return;

    let baseUrl: URL;
    try {
      baseUrl = new URL(configuredBaseUrl);
      if (baseUrl.protocol !== "https:") return;
      if (
        baseUrl.username ||
        baseUrl.password ||
        baseUrl.search ||
        baseUrl.hash ||
        baseUrl.pathname !== "/"
      ) {
        return;
      }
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

    const identifySession = async () => {
      try {
        const response = await fetch("/api/chatwoot/identity", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          headers: { accept: "application/json" },
        });
        if (!response.ok) return;

        const identity = (await response.json()) as ChatwootIdentity;
        if (identity.id && identity.identifierHash && window.$chatwoot) {
          window.$chatwoot.setUser(identity.id, {
            name: identity.name,
            email: identity.email,
            identifier_hash: identity.identifierHash,
          });
        }
      } catch {
        // Anonymous website visitors can still use the public chat widget.
      }
    };

    const onReady = () => {
      setReady(true);
      void identifySession().finally(() => window.$chatwoot?.toggle("open"));
    };

    const onSignedIn = () => {
      void identifySession();
    };
    const onSignedOut = () => {
      window.$chatwoot?.reset();
    };

    window.addEventListener("chatwoot:ready", onReady);
    window.addEventListener("tinlance:auth-signed-out", onSignedOut);
    window.addEventListener("tinlance:auth-signed-in", onSignedIn);

    let script = document.getElementById(scriptId) as HTMLScriptElement | null;
    const runSdk = () => {
      if (!window.chatwootSDK || window.__tinlanceChatwootRunStarted) return;
      window.chatwootSDK.run({ websiteToken, baseUrl: origin });
      window.__tinlanceChatwootRunStarted = true;
    };

    if (!script) {
      script = document.createElement("script");
      script.id = scriptId;
      script.src = origin + "/packs/js/sdk.js";
      script.async = true;
      script.defer = true;
      script.onload = runSdk;
      document.head.appendChild(script);
    } else if (window.chatwootSDK) {
      runSdk();
    } else {
      script.addEventListener("load", runSdk, { once: true });
    }

    return () => {
      window.removeEventListener("chatwoot:ready", onReady);
      window.removeEventListener("tinlance:auth-signed-out", onSignedOut);
      window.removeEventListener("tinlance:auth-signed-in", onSignedIn);
    };
  }, [enabled]);

  function enableChat() {
    try {
      window.sessionStorage.setItem(CHAT_CONSENT_KEY, "granted");
    } catch {
      // Consent remains valid for this page view if storage is unavailable.
    }
    setEnabled(true);
  }

  if (
    !process.env.NEXT_PUBLIC_CHATWOOT_BASE_URL ||
    !process.env.NEXT_PUBLIC_CHATWOOT_WEBSITE_TOKEN ||
    ready
  ) {
    return null;
  }

  return (
    <div className="fixed bottom-5 right-5 z-[80] flex max-w-[min(22rem,calc(100vw-2.5rem))] flex-col gap-2 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <p className="text-sm font-semibold text-neutral-950">
        Chat with Tinlance
      </p>
      <p className="text-xs leading-5 text-neutral-600">
        Start chat to load our Chatwoot support widget. Chat messages and basic
        visitor context will be processed to respond to your request. Do not
        share passwords, API keys, or confidential customer data.
      </p>
      <button
        type="button"
        onClick={enableChat}
        disabled={enabled}
        className="rounded-xl bg-neutral-950 px-4 py-3 text-sm font-semibold text-white transition hover:bg-neutral-800 disabled:cursor-wait disabled:opacity-70"
      >
        {enabled ? "Loading live chat…" : "Start live chat"}
      </button>
    </div>
  );
}
