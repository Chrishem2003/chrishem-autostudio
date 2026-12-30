import { Link } from "@tanstack/react-router";

export const SUPPORT_EMAIL = (import.meta.env["VITE_SUPPORT_EMAIL"] as string | undefined) || "support@your-domain.com";

export function LegalPage({ title, sections }: { title: string; sections: Array<[string, string]> }) {
  return (
    <main className="min-h-screen bg-background px-4 py-10 text-foreground">
      <div className="mx-auto max-w-2xl">
        <Link to="/" className="mono-label">← Back to studio</Link>
        <h1 className="mt-4 font-display text-3xl font-semibold">{title}</h1>
        {sections.map(([heading, body]) => (
          <section key={heading} className="mt-6">
            <h2 className="font-display text-lg font-semibold">{heading}</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{body}</p>
          </section>
        ))}
        <p className="mt-8 text-sm text-muted-foreground">Contact: {SUPPORT_EMAIL}</p>
      </div>
    </main>
  );
}
