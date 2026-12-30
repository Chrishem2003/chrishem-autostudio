import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

export const Route = createFileRoute("/oauth/gmail/return")({
  head: () => ({
    meta: [
      { title: "Connecting Gmail — Chrishem AutoStudio" },
      { name: "description", content: "Finishing your Gmail connection." },
      { property: "og:title", content: "Connecting Gmail — Chrishem AutoStudio" },
      { property: "og:description", content: "Finishing your Gmail connection." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: GmailReturn,
});

function GmailReturn() {
  const [message, setMessage] = useState("Finishing connection…");
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const code = p.get("code");
    const state = p.get("state");
    const ok = Boolean(code && state);
    if (!ok) setMessage(p.get("error") === "access_denied" ? "Gmail permission was not granted." : "Gmail connection didn't complete.");
    window.opener?.postMessage(
      { type: ok ? "gmailOAuthComplete" : "gmailOAuthFailed", code, state },
      window.location.origin,
    );
    window.close();
  }, []);
  return <p className="p-6 text-sm text-muted-foreground">{message}</p>;
}
