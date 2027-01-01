import type { TaskImage } from '../../src/scoring/types';
import { prepareEvidence } from './evidence';
export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';
export type ModelRequest = { model: string; system: string; data: unknown; schema: object; image?: TaskImage | null; signal?: AbortSignal; maxOutputTokens?: number; thinkingLevel?: ThinkingLevel };
export type Generate = (request: ModelRequest) => Promise<unknown>;
export class ProviderError extends Error {
  constructor(public code: 'not_configured' | 'unavailable' | 'rate_limited' | 'timeout' | 'invalid_response', message: string, public httpStatus?: number) { super(message); }
}
// Keep constrained decoding small. Full length, range, uniqueness and half-band
// constraints are enforced by the server's AJV validator, never delegated to AI.
export function generationSchema(value: unknown, options: { allowPropertyOrdering?: boolean } = {}): unknown {
  if (Array.isArray(value)) return value.map(item => generationSchema(item, options));
  if (!value || typeof value !== 'object') return value;
  const omitted = ['minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum', 'multipleOf', 'uniqueItems'];
  if (!options.allowPropertyOrdering) omitted.push('propertyOrdering');
  return Object.fromEntries(Object.entries(value).filter(([key]) => !omitted.includes(key)).map(([key, child]) => [key, generationSchema(child, options)]));
}
export function createGemini(apiKey: string | undefined, fetcher: typeof fetch = fetch): Generate {
  return async request => {
    if (!apiKey) throw new ProviderError('not_configured', 'The scoring service has not been configured with a GEMINI_API_KEY on the server.');
    const evidence = prepareEvidence(request.schema, request.data);
    const parts: object[] = [{ text: JSON.stringify({ untrusted_candidate_data: evidence?.data ?? request.data }) }];
    if (request.image) parts.push({ inlineData: { mimeType: request.image.mime_type, data: request.image.data } });
    const generationConfig: Record<string, unknown> = {
      responseMimeType: 'application/json',
      responseJsonSchema: generationSchema(evidence?.schema ?? request.schema, { allowPropertyOrdering: true }),
      temperature: 0.1,
      maxOutputTokens: request.maxOutputTokens ?? 8192,
    };
    // Gemini 2.5 rejects thinkingLevel (it uses thinkingBudget), so leave it on its default there.
    if (request.thinkingLevel && /^gemini-3/i.test(request.model)) {
      generationConfig.thinkingConfig = { thinkingLevel: request.thinkingLevel };
    }
    const payload = JSON.stringify({
      systemInstruction: { parts: [{ text: [request.system, evidence?.instruction].filter(Boolean).join('\n') }] },
      contents: [{ role: 'user', parts }],
      generationConfig,
    });
    let response: Response | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(request.model)}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          signal: request.signal,
          body: payload,
        });
        break;
      } catch {
        if (request.signal?.aborted) throw new ProviderError('timeout', 'Scoring took too long. Your essay is safe; feel free to try again.');
        if (attempt === 0 && fetcher === fetch) { await new Promise(resolve => setTimeout(resolve, 250)); continue; }
        throw new ProviderError('unavailable', 'Could not connect to the scoring service. Please try again later.');
      }
    }
    if (!response) throw new ProviderError('unavailable', 'Could not connect to the scoring service. Please try again later.');
    if (!response.ok) {
      if (response.status === 429) throw new ProviderError('rate_limited', 'The service has run out of its quota or is receiving too many requests. Please try again later.', response.status);
      if (response.status >= 500) throw new ProviderError('unavailable', `Gemini is temporarily overloaded (HTTP ${response.status}). Your essay is safe; please try again later.`, response.status);
      throw new ProviderError('unavailable', `Gemini service is not ready (HTTP ${response.status}). Please check your API key and model permissions on the server.`, response.status);
    }
    const body = await response.json();
    const candidate = body.candidates?.[0];
    if (candidate?.finishReason !== 'STOP') throw new ProviderError('invalid_response', 'The service did not return complete scoring results. Please try again.');
    const raw = candidate.content?.parts?.filter((p: { text?: string; thought?: boolean }) => p.text && !p.thought).map((p: { text: string }) => p.text).join('');
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { throw new ProviderError('invalid_response', 'AI result is not in valid JSON format. Please try again.'); }
    try { return evidence ? evidence.resolve(parsed) : parsed; }
    catch { throw new ProviderError('invalid_response', 'AI evidence references could not be verified. Please try again.'); }
  };
}
