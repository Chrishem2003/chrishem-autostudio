import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/hooks/use-auth";
import {
  completeGmailConnect,
  disconnectGmail,
  getGmailStatus,
  startGmailConnect,
  verifyGmailSendPermission,
} from "@/lib/gmail.functions";

type GmailState = { connected: boolean; email: string | null; verifiedAt: string | null };

function waitForCode(popup: Window) {
  return new Promise<{ code: string; state: string }>((resolve, reject) => {
    const cleanup = () => {
      window.removeEventListener("message", onMsg);
      window.clearInterval(poll);
    };
    const onMsg = (e: MessageEvent) => {
      const t = e.data?.type;
      if (e.origin !== window.location.origin || e.source !== popup || e.data?.connectorId !== "google_mail") return;
      if (t !== "googleOAuthComplete" && t !== "googleOAuthFailed") return;
      cleanup();
      if (t === "googleOAuthComplete" && typeof e.data.code === "string" && typeof e.data.state === "string") {
        resolve({ code: e.data.code, state: e.data.state });
      } else {
        reject(new Error("Google didn't finish the connection."));
      }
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
  const verify = useServerFn(verifyGmailSendPermission);
  const [state, setState] = useState<GmailState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    if (user) status().then((next) => { if (active) setState(next); })
      .catch(() => { if (active) setState({ connected: false, email: null, verifiedAt: null }); });
    else setState(null);
    return () => { active = false; };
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
      const authorization = await done;
      await complete({ data: authorization });
      const next = await status();
      setState(next);
      toast.success(`Gmail connected${next.email ? ` as ${next.email}` : ""}. Send a test email to verify sending permission.`);
    } catch (e) {
      popup.close();
      toast.error(e instanceof Error ? e.message : "Couldn't connect Gmail.");
    } finally {
      setBusy(false);
    }
  };

  const verifySend = async () => {
    setBusy(true);
    try {
      const result = await verify();
      setState(await status());
      toast.success(`Gmail send permission verified. Google accepted the test email to ${result.recipient}.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gmail verification failed.");
      try { setState(await status()); } catch { /* Keep the last known status visible. */ }
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await disconnect();
      setState({ connected: false, email: null, verifiedAt: null });
      toast.success("Gmail disconnected.");
    } catch {
      toast.error("Couldn't disconnect Gmail. Your connection has not been changed.");
    } finally {
      setBusy(false);
    }
  };

  const verified = Boolean(state?.verifiedAt && Date.now() - Date.parse(state.verifiedAt) < 30 * 24 * 60 * 60 * 1000);

  return (
    <div className="rounded-lg border border-primary/40 bg-card/60 p-2.5">
      <p className="mono-label">Gmail — send real email</p>
      {!user ? (
        <p className="mt-1 text-[11px] text-muted-foreground">Sign in, then connect your own Gmail. Emails are sent from your address.</p>
      ) : (
        <>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {state?.connected
              ? `Connected as ${state.email ?? "your Gmail"}.`
              : "Connect your Gmail account. AutoStudio requests send-only permission, not inbox access."}
          </p>
          {state?.connected ? (
            <p className="mt-1 text-[11px] text-muted-foreground">
              {verified
                ? `Send permission verified on ${new Date(state.verifiedAt!).toLocaleDateString()}.`
                : "Send permission not verified. Send a test email to your own connected address before enabling live workflows."}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button onClick={connect} disabled={busy} className="flex-1 rounded-md border border-primary/60 px-2 py-1 text-[11px] font-semibold text-primary hover:bg-primary/10 disabled:opacity-60">
              {busy ? "Working…" : state?.connected ? "Reconnect Gmail" : "Connect Gmail"}
            </button>
            {state?.connected ? (
              <>
                <button onClick={verifySend} disabled={busy} className="flex-1 rounded-md border border-action/50 px-2 py-1 text-[11px] font-semibold text-action hover:bg-action/10 disabled:opacity-60">
                  {busy ? "Working…" : verified ? "Verify again" : "Send test email"}
                </button>
                <button onClick={remove} disabled={busy} className="rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-destructive">
                  Disconnect
                </button>
              </>
            ) : null}
          </div>
          <p className="mt-2 text-[10px] text-muted-foreground">
            The test message goes only to the connected Gmail address. Verification is recorded only after Google accepts the message.
          </p>
        </>
      )}
    </div>
  );
}
