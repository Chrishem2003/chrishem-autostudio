type AIMessage = { role: "system" | "user" | "assistant"; content: string };

const RESPONSES_ENDPOINT = "https://api.openai.com/v1/responses";

export async function requestAIText(
  input: AIMessage[],
  timeoutMs = 25_000,
): Promise<string | null> {
  const apiKey = process.env["OPENAI_API_KEY"];
  if (!apiKey) return null;

  try {
    const response = await fetch(RESPONSES_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: process.env["AUTOSTUDIO_AI_MODEL"] || "gpt-4.1-mini",
        input,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;

    const payload = (await response.json()) as {
      output_text?: string;
      output?: Array<{ content?: Array<{ text?: string }> }>;
    };
    const text =
      payload.output_text ??
      (payload.output ?? []).flatMap((item) => item.content ?? []).map((part) => part.text ?? "").join("");
    return text.trim() || null;
  } catch {
    return null;
  }
}
