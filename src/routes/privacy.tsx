import { createFileRoute } from "@tanstack/react-router";
import { LegalPage } from "@/components/LegalPage";

export const Route = createFileRoute("/privacy")({
  head: () => ({ meta: [{ title: "Privacy Policy — Chrishem AutoStudio" }] }),
  component: () => (
    <LegalPage title="Privacy Policy" sections={[
      ["What we collect", "Your email and profile name, the automations you save, their run history, usage counts, and payment records. Payment details are handled by Paddle, our merchant of record, and never stored by us."],
      ["Connected accounts", "If you connect Gmail we request permission to send email and to read your email address. We never read your inbox. The connection token is stored encrypted and is deleted when you disconnect."],
      ["AI features", "When you use an AI feature, the text you give that step is sent to our AI model provider to produce the result."],
      ["Service providers", "We use providers for hosting, the database and sign-in, payments, email and AI. They process data only to run the service."],
      ["Your rights", "You can ask for a copy of your data, a correction, or deletion of your account by contacting us."],
    ]} />
  ),
});
