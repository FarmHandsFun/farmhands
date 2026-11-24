// The Mayor's only door to a model: one OpenAI-compatible chat call (LLM_BASE_URL), the main model first and
// LLM_FALLBACK_MODEL when it fails, so one provider going down doesn't stop the epoch. Any router or provider works
// without a code change; the address and key stay in the server's env, never in the repo.

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  models: string[]; // tried in order
  timeoutMs?: number;
}

export function llmFromEnv(): LlmConfig {
  const { LLM_BASE_URL, LLM_API_KEY, LLM_MODEL, LLM_FALLBACK_MODEL } = process.env;
  if (!LLM_BASE_URL || !LLM_API_KEY || !LLM_MODEL) throw new Error("set LLM_BASE_URL, LLM_API_KEY and LLM_MODEL");
  return { baseUrl: LLM_BASE_URL.replace(/\/$/, ""), apiKey: LLM_API_KEY, models: [LLM_MODEL, ...(LLM_FALLBACK_MODEL ? [LLM_FALLBACK_MODEL] : [])] };
}

/** The first {...} block of a reply: models wrap JSON in prose or fences now and then. */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in the reply");
  return JSON.parse(text.slice(start, end + 1));
}

/** One completion as text, from the first model that answers. Throws only when every model failed. */
export async function chat(cfg: LlmConfig, system: string, user: string): Promise<{ text: string; model: string }> {
  const errors: string[] = [];
  for (const model of cfg.models) {
    try {
      const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({ model, stream: false, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
        signal: AbortSignal.timeout(cfg.timeoutMs ?? 180_000),
      });
      const body: any = await res.json().catch(() => ({}));
      const text = body?.choices?.[0]?.message?.content;
      if (!res.ok || typeof text !== "string" || !text) throw new Error(`HTTP ${res.status} ${JSON.stringify(body).slice(0, 160)}`);
      return { text, model };
    } catch (err) {
      errors.push(`${model}: ${(err as Error).message}`);
    }
  }
  throw new Error(`every model failed: ${errors.join(" | ")}`);
}
