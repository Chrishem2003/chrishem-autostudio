import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/hooks/use-auth";
import { completeGmailConnect, disconnectGmail, getGmailStatus, sendGmailTest, startGmailConnect } from "@/lib/gmail.functions";

type Grant = { code: string; state: string };

function waitForCode(popup: Window) {
  return new Promise<Grant>((resolve, reject) => {
    const cleanup = () => {
      window.removeEventListener("message", onMsg);
      window.clearInterval(poll);
    };
    const onMsg = (e: MessageEvent) => {
      const t = e.data?.type;
      if (e.origin !== window.location.origin || e.source !== popup) return;
      if (t !== "gmailOAuthComplete" && t !== "gmailOAuthFailed") return;
      cleanup();
      if (t === "gmailOAuthComplete") resolve({ code: String(e.data.code), state: String(e.data.state) });
      else reject(new Error("Google didn't finish the connection."));
    };
    window.addEventListener("message", onMsg);
    const poll = window.setInterval(() => {
      if (popup.closed) {
        cleanup();
        reject(new Error("The Google window was closed before finishing."));
      }
    }, 500);
  });
}

export function GmailConnect() {
  const { user } = useAuth();
  const start = useServerFn(startGmailConnect);
  const complete = useServerFn(completeGmailConnect);
  const status = useServerFn(getGmailStatus);
  const disconnect = useServerFn(disconnectGmail);
  const sendTest = useServerFn(sendGmailTest);
  const [state, setState] = useState<{ connected: boolean; email: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) status().then(setState).catch(() => setState({ connected: false, email: null }));
  }, [user, status]);

  const connect = async () => {
    const popup = window.open("", "gmail-oauth", "width=600,height=720");
    if (!popup) {
      toast.error("Your browser blocked the Google window. Allow pop-ups and try again.");
      return;
    }
    setBusy(true);
    try {
      const { authorizationUrl } = await start();
      const done = waitForCode(popup);
      popup.location.href = authorizationUrl;
      const grant = await done;
      const was = state?.connected;
      await complete({ data: grant });
      const next = await status();
      setState(next);
      toast.success(was ? "Reconnected to Gmail." : `Gmail connected${next.email ? ` as ${next.email}` : ""}.`);
    } catch (e) {
      popup.close();
      toast.error(e instanceof Error ? e.message : "Couldn't connect Gmail.");
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    try {
      const { email } = await sendTest();
      toast.success(`Test email sent to ${email}.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't send the test email.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    await disconnect().catch(() => toast.error("Couldn't disconnect Gmail."));
    setState({ connected: false, email: null });
    setBusy(false);
    toast.success("Gmail disconnected.");
  };

  return (
    <div className="rounded-lg border border-primary/40 bg-card/60 p-2.5">
      <p className="mono-label">Gmail — send real email</p>
      {!user ? (
        <p className="mt-1 text-[11px] text-muted-foreground">Sign in, then connect your own Gmail. Emails are sent from your address.</p>
      ) : (
        <>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {state?.connected
              ? `Connected as ${state.email ?? "your Gmail"}. "Send Gmail" steps send for real when you press Run.`
              : "Connect once, then add a “Send Gmail” step, fill in To, Subject and Message, and press Run. We only ask permission to send — never to read your inbox."}
          </p>
          <div className="mt-2 flex gap-1.5">
            <button onClick={connect} disabled={busy} className="flex-1 rounded-md border border-primary/60 px-2 py-1 text-[11px] font-semibold text-primary hover:bg-primary/10 disabled:opacity-60">
              {busy ? "Working…" : state?.connected ? "Reconnect Gmail" : "Connect Gmail"}
            </button>
            {state?.connected ? (
              <button onClick={test} disabled={busy} className="rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-primary">
                Send test
              </button>
            ) : null}
            {state?.connected ? (
              <button onClick={remove} disabled={busy} className="rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-destructive">
                Disconnect
              </button>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
