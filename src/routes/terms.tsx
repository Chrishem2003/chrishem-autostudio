import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "@/components/LegalPage";

export const Route = createFileRoute("/terms")({
  head: () => ({ meta: [{ title: "Terms of Service — Chrishem AutoStudio" }] }),
  component: () => (
    <LegalPage title="Terms of Service" sections={[
      ["The service", "Chrishem AutoStudio lets you design and run automations. You are responsible for what your automations send, to whom, and for having permission to do it."],
      ["Acceptable use", "Do not use the service for spam, fraud, harassment, unlawful data collection, or to attack or overload other systems. We may suspend accounts that do."],
      ["Plans and payment", "Paid plans are billed monthly in advance through Flutterwave. A one-month purchase ends after one month unless you buy again. Auto-renew plans charge your card each month until cancelled. Allowances reset each calendar month and unused amounts do not carry over."],
      ["Cancellation and refunds", "You can cancel auto-renew at any time and keep your plan until the paid period ends. Contact us about a refund within 7 days of a charge if the service did not work as described."],
      ["Availability and liability", "The service is provided as is. Automations can fail or be delayed, so do not rely on them for safety-critical tasks. To the extent the law allows, our liability is limited to what you paid in the last three months."],
      ["Changes", "We may update these terms and will post the new version here."],
    ]} />
  ),
});
