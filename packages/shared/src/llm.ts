/**
 * Optional lightweight LLM explanation layer (PRD Section 4.5).
 * Reads LLM_PROVIDER (openai | anthropic), LLM_MODEL, and LLM_API_KEY from env.
 * If LLM_API_KEY is empty, skips silently — deterministic parser always stays authoritative.
 */
export async function generateLlmExplanation(prompt: string): Promise<string | undefined> {
  const apiKey = process.env.LLM_API_KEY?.trim();
  if (!apiKey) return undefined;

  const provider = (process.env.LLM_PROVIDER ?? "openai").toLowerCase();
  const model = process.env.LLM_MODEL ?? (provider === "anthropic" ? "claude-3-5-haiku-latest" : "gpt-4o-mini");

  try {
    if (provider === "anthropic") {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: 120,
          messages: [{ role: "user", content: prompt }],
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return undefined;
      const data = (await res.json()) as { content?: Array<{ text?: string }> };
      return data.content?.[0]?.text?.trim();
    }

    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 120,
        temperature: 0,
        messages: [{ role: "user", content: prompt }],
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return data.choices?.[0]?.message?.content?.trim();
  } catch {
    return undefined;
  }
}
