import { createValuationAnalysisPort } from './valuationAnalysisProtocol.js';

const EXPLAIN_URL = 'http://127.0.0.1:11434/api/chat';

/** @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-007 */
export function createOllamaValuationAnalysis({ model, timeoutMs, maxOutputTokens, fetchImpl = globalThis.fetch }) {
  if (typeof model !== 'string' || !model.trim() || !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 || timeoutMs > 2147483647 || !Number.isSafeInteger(maxOutputTokens) ||
      maxOutputTokens < 1 || typeof fetchImpl !== 'function') throw new TypeError('Invalid Ollama valuation configuration.');

  return createValuationAnalysisPort(async ({ messages, schema }) => {
    const response = await fetchImpl(EXPLAIN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: model.trim(), stream: false, format: schema, options: { num_predict: maxOutputTokens }, messages,
      }),
    });
    if (!response.ok) return null;
    return (await response.json()).message?.content;
  });
}
