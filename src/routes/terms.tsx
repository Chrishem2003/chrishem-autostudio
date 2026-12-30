import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "@/components/LegalPage";

export const Route = createFileRoute("/terms")({
  head: () => ({ meta: [{ title: "Terms of Service — Chrishem AutoStudio" }] }),
  component: () => (
    <LegalPage title="Terms of Service" sections={[
      ["The service", "Chrishem AutoStudio lets you design and run automations. You are responsible for what your automations send, to whom, and for having permission to do it."],
      ["Acceptable use", "Do not use the service for spam, fraud, harassment, unlawful data collection, or to attack or overload other systems. We may suspend accounts that do."],
      ["Plans and payment", "Our order process is conducted by our online reseller Paddle.com, which is the Merchant of Record for all orders. Paid plans renew monthly until cancelled. Plan AI credits reset at each renewal and do not carry over. Extra credit packs do not expire while your account is open. Live run allowances reset each calendar month."],
      ["Cancellation and refunds", "You can cancel at any time and keep your plan until the paid period ends. You may ask for a refund within 14 days of a charge. A refunded purchase removes the plan or credits it bought."],
      ["Availability and liability", "The service is provided as is. Automations can fail or be delayed, so do not rely on them for safety-critical tasks. To the extent the law allows, our liability is limited to what you paid in the last three months."],
      ["Changes", "We may update these terms and will post the new version here."],
    ]} />
  ),
});
