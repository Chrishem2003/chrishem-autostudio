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
    const notify = (type: "googleOAuthComplete" | "googleOAuthFailed", code?: string, state?: string) => {
      window.opener?.postMessage(
        { type, connectorId: "google_mail", code: code ?? null, state: state ?? null },
        window.location.origin,
      );
      window.close();
    };
    const error = p.get("error");
    if (error) {
      setMessage(error === "access_denied" ? "Google access was cancelled." : "Google couldn't complete the Gmail connection.");
      notify("googleOAuthFailed");
      return;
    }
    const code = p.get("code");
    const state = p.get("state");
    if (!code || !state) {
      setMessage("Google returned an incomplete authorization response.");
      notify("googleOAuthFailed");
      return;
    }
    notify("googleOAuthComplete", code, state);
  }, []);
  return <p className="p-6 text-sm text-muted-foreground">{message}</p>;
}
