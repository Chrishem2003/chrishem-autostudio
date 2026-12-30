/** Pure: turns a Paddle webhook body into the one action it calls for. */
export type PaddleAction =
  | { type: "payment"; transactionId: string; userId: string | null; priceId: string; amount: number; currency: string; periodEnd: string | null; subscriptionId: string | null; customerId: string | null }
  | { type: "cancelled"; subscriptionId: string }
  | { type: "refund"; transactionId: string }
  | { type: "ignore" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v: unknown) => (typeof v === "string" && v ? v : null);

export function readPaddleEvent(body: unknown): PaddleAction {
  const event = body as { event_type?: string; data?: Record<string, any> } | null;
  const data = event?.data;
  if (!data || !text(data["id"])) return { type: "ignore" };

  if (event.event_type === "transaction.completed") {
    const priceId = text(data["items"]?.[0]?.price?.id);
    const currency = text(data["currency_code"]);
    // Card updates complete as $0 transactions; only money received buys anything.
    if (!priceId || !currency || !(Number(data["details"]?.totals?.total) > 0)) return { type: "ignore" };
    const userId = text(data["custom_data"]?.user_id);
    return {
      type: "payment",
      transactionId: data["id"],
      userId: userId && UUID.test(userId) ? userId : null,
      priceId,
      amount: Number(data["details"]?.totals?.total ?? 0) / 100,
      currency,
      periodEnd: text(data["billing_period"]?.ends_at),
      subscriptionId: text(data["subscription_id"]),
      customerId: text(data["customer_id"]),
    };
  }
  if (event.event_type === "subscription.canceled") return { type: "cancelled", subscriptionId: data["id"] };
  if (event.event_type === "adjustment.created" || event.event_type === "adjustment.updated") {
    const reverses = data["action"] === "chargeback" || (data["action"] === "refund" && data["type"] === "full");
    const transactionId = text(data["transaction_id"]);
    if (reverses && data["status"] === "approved" && transactionId) return { type: "refund", transactionId };
  }
  return { type: "ignore" };
}
