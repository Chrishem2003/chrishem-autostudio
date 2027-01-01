import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { getWebhookUrl } from "@/lib/webhook.functions";

export function WebhookLink({ automationId, onNewKey }: { automationId: string | undefined; onNewKey: () => void }) {
  const load = useServerFn(getWebhookUrl);
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");

  const show = async () => {
    if (!automationId) return setText("Save this flow first.");
    try {
      setUrl((await load({ data: { automationId } })).url);
      setText("Post JSON or a website form here while the flow is live. Anyone with this link can start it.");
    } catch (error) {
      setText(error instanceof Error ? error.message : "Could not get the link.");
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-border bg-surface-raised p-3 text-xs">
      <p className="mono-label">Incoming link</p>
      {url ? (
        <input readOnly value={url} onFocus={(e) => e.target.select()} className="w-full rounded border border-input bg-background px-2 py-1 font-mono" />
      ) : null}
      <div className="flex gap-2">
        <button type="button" onClick={() => void show()} className="rounded-md border border-border px-2 py-1">Show link</button>
        <button type="button" className="rounded-md border border-border px-2 py-1"
          onClick={() => { onNewKey(); setUrl(""); setText("Save the flow to switch to the new link. The old one then stops working."); }}>
          Replace link
        </button>
      </div>
      {text ? <p className="text-muted-foreground">{text}</p> : null}
    </div>
  );
}
