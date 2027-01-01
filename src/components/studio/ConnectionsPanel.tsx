import { requiredTools, AUTH_LABEL, type Connection } from "@/lib/connections";
import type { Workflow } from "@/lib/workflow";
import { cn } from "@/lib/utils";
import { GmailConnect } from "./GmailConnect";

interface Props {
  workflow: Workflow | null;
}

/**
 * Only Gmail currently has a real server-side OAuth exchange in this app.
 * Never create a localStorage "connected" flag for providers without a
 * credential exchange and server-side verification path.
 */
export function ConnectionsPanel({ workflow }: Props) {
  const needed = requiredTools(workflow);

  return (
    <div className="space-y-3 p-3">
      <GmailConnect />
      <div className="rounded-lg border border-border bg-card/60 p-2.5">
        <p className="mono-label">Accounts this flow needs</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {needed.length === 0
            ? "No external accounts are required by the current flow."
            : "Connection readiness is based on real provider-specific authentication, not a local success flag."}
        </p>
      </div>

      <div className="space-y-1.5">
        {needed.map((item) => {
          const isGmail = item.tool.toLowerCase() === "gmail" || item.tool.toLowerCase() === "google";
          return (
            <div key={item.tool} className="rounded-lg border border-border bg-card/50 px-3 py-2">
              <div className="flex items-center gap-2">
                <span className={cn("size-1.5 rounded-full", isGmail ? "bg-amber-500" : "bg-muted-foreground")} />
                <span className="text-sm font-medium">{item.tool}</span>
                <span className="ml-auto text-[10px] text-muted-foreground">
                  {item.steps} step{item.steps === 1 ? "" : "s"}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {isGmail
                  ? "Use the Gmail OAuth panel above. A saved OAuth connection is still distinct from a recent successful test send."
                  : `Not connected · ${AUTH_LABEL[item.auth]} setup is not yet available in this deployment.`}
              </p>
              {!isGmail ? (
                <p className="mt-1 text-[10px] text-muted-foreground">
                  This connector remains unavailable for live execution until its secure account authorization and verification flow is implemented.
                </p>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="rounded-lg border border-border bg-surface-raised p-2.5">
        <p className="mono-label">Connection security</p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          AutoStudio will not report an account as connected because a button was clicked, and will not report it as verified until the server records provider-specific evidence.
        </p>
      </div>
    </div>
  );
}
