import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { decideApproval, listApprovals } from "@/lib/approvals.functions";

export function Approvals() {
  const list = useServerFn(listApprovals);
  const decide = useServerFn(decideApproval);
  const q = useQuery({ queryKey: ["approvals"], queryFn: () => list(), refetchInterval: 15_000 });
  const m = useMutation({
    mutationFn: (input: { approvalId: string; approve: boolean }) => decide({ data: input }),
    onSettled: () => q.refetch(),
  });

  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (q.error) return <p className="text-sm text-destructive">Couldn't load approvals. <button onClick={() => q.refetch()} className="underline">Try again</button></p>;
  const rows = q.data ?? [];
  return (
    <div className="space-y-3">
      {m.error && <p role="alert" className="text-sm text-destructive">{m.error.message}</p>}
      {!rows.length && <p className="text-sm text-muted-foreground">Nothing is waiting for you. A flow with a “Human approval” step pauses here until you decide.</p>}
      {rows.map((a) => (
        <div key={a.id} className="rounded-xl border border-border bg-surface p-4">
          <p className="font-medium">{a.flowName} — {a.stepName}</p>
          {a.note && <p className="mt-1 text-sm">{a.note}</p>}
          <p className="mono-label">Expires {new Date(a.expiresAt).toLocaleString()}</p>
          {a.facts.length > 0 && (
            <dl className="mt-2 space-y-1 border-t border-border pt-2 text-xs">
              {a.facts.map((f, i) => (
                <div key={i} className="flex flex-wrap gap-2"><dt className="text-muted-foreground">{f.name}</dt><dd className="min-w-0 break-words">{f.value}</dd></div>
              ))}
            </dl>
          )}
          <div className="mt-3 flex gap-2 text-sm">
            <button disabled={m.isPending} onClick={() => m.mutate({ approvalId: a.id, approve: true })} className="rounded-md bg-primary px-3 py-1.5 text-primary-foreground">Approve</button>
            <button disabled={m.isPending} onClick={() => m.mutate({ approvalId: a.id, approve: false })} className="rounded-md border border-border px-3 py-1.5 text-destructive">Reject</button>
          </div>
        </div>
      ))}
    </div>
  );
}
