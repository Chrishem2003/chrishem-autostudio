import { createServerFn } from "@tanstack/react-start";

export interface ComposeInput {
  intent: string;
  vertical: string;
  candidates: Array<{ id: string; label: string; kind: string; tool: string; summary: string }>;
}

export interface ComposeResult {
  ok: boolean;
  defIds: string[];
  rationale: string;
  error?: string;
}

/**
 * Turns a business outcome sentence into an ordered list of step ids picked from
 * the candidate catalog. Failure is never fatal — the client falls back to the
 * offline planner in `intent.ts`.
 */
export const composeFlow = createServerFn({ method: "POST" })
  .inputValidator((input: ComposeInput) => {
    if (!input || typeof input.intent !== "string" || input.intent.trim().length < 3) {
      throw new Error("Describe the outcome in a sentence.");
    }
    return {
      intent: input.intent.slice(0, 2000),
      vertical: String(input.vertical ?? "general"),
      candidates: (input.candidates ?? []).slice(0, 80),
    };
  })
  .handler(async ({ data }): Promise<ComposeResult> => {
    if (!process.env["OPENAI_API_KEY"]) {
      return { ok: false, defIds: [], rationale: "", error: "AI is not configured on this deployment." };
    }

    const catalog = data.candidates
      .map((candidate) => `${candidate.id} | ${candidate.kind} | ${candidate.tool} | ${candidate.label} — ${candidate.summary}`)
      .join("\n");

    const prompt = [
      `Business outcome: "${data.intent}"`,
      `Industry section: ${data.vertical}`,
      "",
      "Available steps (id | kind | tool | label — summary):",
      catalog,
      "",
      "Design the shortest reliable pipeline that achieves the outcome.",
      "Rules: exactly one trigger first, then logic/ai/action steps in execution order, 3-8 steps total, use only ids from the list.",
      'Reply with JSON only: {"defIds":["..."],"rationale":"one short sentence"}',
    ].join("\n");

    try {
      const { requestAIText } = await import("./ai-provider.server");
      const responseText = await requestAIText([
        {
          role: "system",
          content: "You are an automation architect. You answer with strict JSON and nothing else.",
        },
        { role: "user", content: prompt },
      ], 25_000);
      if (!responseText) {
        return { ok: false, defIds: [], rationale: "", error: "AI planner request failed. The offline planner is available; please retry shortly." };
      }

      const jsonStart = responseText.indexOf("{");
      const jsonEnd = responseText.lastIndexOf("}");
      if (jsonStart < 0 || jsonEnd <= jsonStart) {
        return { ok: false, defIds: [], rationale: "", error: "AI returned an invalid plan. The offline planner is available." };
      }
      const jsonSlice = responseText.slice(jsonStart, jsonEnd + 1);
      const plan = JSON.parse(jsonSlice) as { defIds?: unknown; rationale?: unknown };
      const allowed = new Set(data.candidates.map((candidate) => candidate.id));
      const defIds = Array.isArray(plan.defIds)
        ? plan.defIds.filter((id): id is string => typeof id === "string" && allowed.has(id)).slice(0, 8)
        : [];
      if (defIds.length === 0) return { ok: false, defIds: [], rationale: "", error: "AI returned no usable steps." };
      return { ok: true, defIds, rationale: typeof plan.rationale === "string" ? plan.rationale : "" };
    } catch {
      return {
        ok: false,
        defIds: [],
        rationale: "",
        error: "AI planner request failed. The offline planner is available; please retry shortly.",
      };
    }
  });
