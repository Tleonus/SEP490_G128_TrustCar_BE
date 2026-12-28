import { setTimeout as delay } from 'node:timers/promises';
import { createValuationAnalysisPort } from './valuationAnalysisProtocol.js';
import logger from '../../../utils/logger.js';

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
const MAX_COMPLETION_TOKENS = 2048;
const transientStatus = new Set([408, 429, 500, 502, 503, 504]);
const transientNetwork = new Set(['ECONNRESET', 'EAI_AGAIN', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET']);
const warn = (reason, status) => logger.warn('[cpo:gemini]', reason, ...(Number.isInteger(status) ? [status] : []));

function retryDelay(response) {
  const header = response?.headers?.get('retry-after');
  if (!header) return 250;
  if (/^\d+$/.test(header)) return Number(header) * 1000;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 250;
}

function networkFailure(error, signal) {
  if (signal.aborted || error?.name === 'TimeoutError') return 'timeout';
  return transientNetwork.has(error?.cause?.code) ? 'temporary_network_error' : 'request_failed';
}

function geminiChatConfig(env) {
  const baseUrl = env.CHAT_LLM_BASE_URL?.trim().replace(/\/+$/, '');
  if (baseUrl !== GEMINI_BASE_URL) return {};
  return { apiKey: env.CHAT_LLM_API_KEY?.trim(), model: env.CHAT_LLM_MODEL?.trim() };
}

function valuationReasoningEffort(model) {
  const major = Number(/^gemini-(\d+)(?:[.-]|$)/i.exec(model)?.[1]);
  // Gemini 2.5 Pro requires thinking, unlike Gemini 2.5 Flash.
  if (major >= 3 || /^gemini-2\.5-pro(?:-|$)/i.test(model)) return 'low';
  if (/^gemini-2\.5-flash(?:-|$)/i.test(model)) return 'none';
  return undefined;
}

export function createConfiguredGeminiValuationAnalysis(env, fetchImpl = globalThis.fetch) {
  const chat = geminiChatConfig(env);
  const apiKey = env.TRUSTCAR_CPO_GEMINI_API_KEY?.trim() || chat.apiKey;
  const model = env.TRUSTCAR_CPO_GEMINI_MODEL?.trim() || chat.model;
  if (!apiKey || !/^gemini-[a-z0-9.-]+$/i.test(model ?? '')) {
    warn('configuration_missing');
    return null;
  }
  const configuredTimeout = Number(env.TRUSTCAR_CPO_GEMINI_TIMEOUT_MS);
  const timeoutMs = Number.isSafeInteger(configuredTimeout) && configuredTimeout > 0 && configuredTimeout <= 60000
    ? configuredTimeout : 15000;
  return createGeminiValuationAnalysis({ apiKey, model, timeoutMs, fetchImpl });
}

/** @ears .sdd/features/kan-80-81-customer-cpo-sell-request/SPEC.md#REQ-007 */
export function createGeminiValuationAnalysis({ apiKey, model, timeoutMs, fetchImpl = globalThis.fetch }) {
  return createValuationAnalysisPort(async ({ messages, schema }) => {
    const request = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      redirect: 'error',
      body: JSON.stringify({
        model,
        max_completion_tokens: MAX_COMPLETION_TOKENS,
        reasoning_effort: valuationReasoningEffort(model),
        response_format: { type: 'json_schema', json_schema: { name: 'valuation_factors', strict: true, schema } },
        messages,
      }),
    };
    const deadline = performance.now() + timeoutMs;
    const retryBudget = Math.min(5000, Math.floor(timeoutMs / 3));

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const remaining = Math.floor(deadline - performance.now());
      if (remaining < 1) break;
      const signal = AbortSignal.timeout(Math.max(1, remaining - (attempt === 0 ? retryBudget : 0)));
      let response;
      let waitMs;
      try {
        response = await fetchImpl(`${GEMINI_BASE_URL}/chat/completions`, { ...request, signal });
        if (!response.ok) {
          const { status } = response;
          warn(status === 429 ? 'quota_or_rate_limit' : transientStatus.has(status) ? 'temporary_http_error' : 'http_error', status);
          if (transientStatus.has(status)) waitMs = retryDelay(response);
          await response.body?.cancel().catch(() => {});
        } else {
          const completion = (await response.json())?.choices?.[0];
          if (completion?.finish_reason === 'stop' && typeof completion.message?.content === 'string') {
            return completion.message.content;
          }
          warn(completion?.finish_reason === 'length' ? 'output_truncated' : 'invalid_completion');
          return null;
        }
      } catch (error) {
        const reason = error instanceof SyntaxError ? 'invalid_provider_json' : networkFailure(error, signal);
        warn(reason);
        if (reason === 'timeout' || reason === 'temporary_network_error') waitMs = retryDelay();
      }
      if (attempt !== 0 || waitMs === undefined || deadline - performance.now() <= waitMs + 1) break;
      await delay(waitMs);
    }
    return null;
  }, { onInvalidResponse: () => warn('invalid_factors') });
}
