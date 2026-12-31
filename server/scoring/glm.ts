import { prepareEvidence } from './evidence';
import { generationSchema, ProviderError } from './gemini';
import type { Generate } from './gemini';

export type GlmEnv = { GLM53FLASH_URL?: string; GLM53FLASH_MODEL_NAME?: string; GLM53FLASH_API_KEY?: string };

export function createGlm(env: GlmEnv, fetcher: typeof fetch = fetch): { model: string; generate: Generate } | undefined {
  const model = env.GLM53FLASH_MODEL_NAME?.trim();
  const key = env.GLM53FLASH_API_KEY?.trim();
  if (!model || !key || !env.GLM53FLASH_URL) return;
  let endpoint: URL;
  try { endpoint = new URL(env.GLM53FLASH_URL); } catch { return; }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return;
  const path = endpoint.pathname.replace(/\/+$/, '');
  endpoint.pathname = path.endsWith('/chat/completions') ? path : `${path}/chat/completions`;

  return { model, generate: async request => {
    const evidence = prepareEvidence(request.schema, request.data);
    const content: object[] = [{ type: 'text', text: JSON.stringify({ untrusted_candidate_data: evidence?.data ?? request.data }) }];
    if (request.image) content.unshift({ type: 'image_url', image_url: { url: `data:${request.image.mime_type};base64,${request.image.data}` } });
    let response: Response;
    try {
      response = await fetcher(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        signal: request.signal,
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: [request.system, evidence?.instruction].filter(Boolean).join('\n') },
            { role: 'user', content },
          ],
          response_format: { type: 'json_schema', json_schema: { name: 'writing_result', strict: true, schema: generationSchema(evidence?.schema ?? request.schema) } },
          stream: false,
          temperature: 0.1,
          max_tokens: request.maxOutputTokens ?? 8192,
        }),
      });
    } catch {
      if (request.signal?.aborted) throw new ProviderError('timeout', 'Scoring took too long. Your essay is safe; feel free to try again.');
      throw new ProviderError('unavailable', 'Could not connect to the fallback scoring service. Your essay is safe.');
    }
    if (!response.ok) throw new ProviderError(response.status === 429 ? 'rate_limited' : 'unavailable', `The fallback scoring service is unavailable (HTTP ${response.status}). Your essay is safe.`, response.status);
    try {
      const body = await response.json();
      const choice = body.choices?.[0];
      if (choice?.finish_reason !== 'stop' || typeof choice.message?.content !== 'string') throw new Error('Incomplete result.');
      const parsed = JSON.parse(choice.message.content);
      return evidence ? evidence.resolve(parsed) : parsed;
    } catch {
      throw new ProviderError('invalid_response', 'The fallback model did not return a complete, verifiable result. Please try again.');
    }
  } };
}
