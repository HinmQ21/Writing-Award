import { scoreWriting } from './engine';
import { createGemini, ProviderError } from './gemini';
import type { Generate } from './gemini';
import { InputError, MAX_BODY_BYTES } from './schemas';
import type { EngineOptions } from './engine';
import { createGlm } from './glm';
import type { GlmEnv } from './glm';

export type ScoringEnv = GlmEnv & { GEMINI_API_KEY?: string; GEMINI_ANALYZER_MODEL?: string; GEMINI_ANALYZER_FALLBACK_MODEL?: string; GEMINI_EXAMINER_MODEL?: string; GEMINI_EXAMINER_FALLBACK_MODEL?: string; GEMINI_FEEDBACK_MODEL?: string };
export const responseJson = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
export async function handleScoring(request: Request, env: ScoringEnv, generate?: Generate, log: (event: object) => void = event => console.info(JSON.stringify(event)), operation: (raw: unknown, options: EngineOptions) => Promise<unknown> = scoreWriting): Promise<Response> {
  if (request.method === 'GET') return responseJson({ configured: !!env.GEMINI_API_KEY });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return responseJson({ error: 'Requests must be sent from this application.' }, 403);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return responseJson({ error: 'Requests require application/json format.' }, 415);
  const deadline = AbortSignal.timeout(55_000);
  try {
    if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) return responseJson({ error: 'Data exceeds 3 MB.' }, 413);
    const reader = request.body?.getReader();
    if (!reader) throw new InputError('The request has no content.');
    let size = 0; const chunks: Uint8Array[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BODY_BYTES) { await reader.cancel(); return responseJson({ error: 'Data exceeds 3 MB.' }, 413); }
      chunks.push(value);
    }
    let raw: unknown;
    try { raw = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new InputError('Invalid JSON content.'); }
    const glm = createGlm(env);
    const gemini = createGemini(env.GEMINI_API_KEY);
    const analyzerFallbacks = [glm?.model, env.GEMINI_ANALYZER_FALLBACK_MODEL].filter((m): m is string => !!m?.trim());
    const examinerFallbacks = [glm?.model, env.GEMINI_EXAMINER_FALLBACK_MODEL].filter((m): m is string => !!m?.trim());
    return responseJson(await operation(raw, {
      generate: generate ?? (modelRequest => glm && modelRequest.model === glm.model ? glm.generate(modelRequest) : gemini(modelRequest)),
      analyzerModel: env.GEMINI_ANALYZER_MODEL,
      analyzerFallbackModel: analyzerFallbacks[0],
      analyzerFallbackModels: analyzerFallbacks,
      examinerModel: env.GEMINI_EXAMINER_MODEL,
      examinerFallbackModel: examinerFallbacks[0],
      examinerFallbackModels: examinerFallbacks,
      signal: AbortSignal.any([deadline, request.signal]),
      log,
    }));
  } catch (error) {
    if (error instanceof InputError) return responseJson({ error: error.message, code: 'invalid_input' }, 400);
    if (error instanceof ProviderError) return responseJson({ error: error.message, code: error.code }, error.code === 'not_configured' ? 503 : error.code === 'rate_limited' ? 429 : error.code === 'timeout' ? 504 : 502);
    log({ event: 'scoring_error', code: 'internal_error' });
    return responseJson({ error: 'Unable to score your essay right now. Your content is saved; please try again.', code: 'internal_error' }, 500);
  }
}
