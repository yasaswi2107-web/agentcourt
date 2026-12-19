import {
  LlmHttpError,
  LlmParseError,
  LlmRateLimitError,
  LlmTimeoutError,
  type LlmClient,
  type LlmRequest,
} from './types';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const DEFAULT_TIMEOUT_MS = 20000;
const DEFAULT_MAX_OUTPUT_TOKENS = 1024;

export interface GeminiClientOptions {
  apiKey: string;
  model?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface GeminiCandidate {
  finishReason?: string;
  content?: {
    parts?: Array<{
      text?: string;
      thought?: boolean;
    }>;
  };
}

interface GeminiResponsePayload {
  candidates?: GeminiCandidate[];
}

/**
 * Browser-safe Gemini REST client using native fetch only.
 * The API key is sent EXCLUSIVELY in the `x-goog-api-key` header — never in
 * the URL, console logs, or error messages.
 */
export function createGeminiClient({
  apiKey,
  model = DEFAULT_GEMINI_MODEL,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}: GeminiClientOptions): LlmClient {
  const cleanModel = model.trim() || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

  return {
    async generateJson(req: LlmRequest): Promise<unknown> {
      const controller = new AbortController();
      let timedOut = false;

      const onExternalAbort = () => controller.abort();
      if (req.signal) {
        if (req.signal.aborted) {
          throw new DOMException('Request aborted', 'AbortError');
        }
        req.signal.addEventListener('abort', onExternalAbort, { once: true });
      }

      const timer = globalThis.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);

      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: req.system }],
            },
            contents: [
              {
                role: 'user',
                parts: [{ text: req.user }],
              },
            ],
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema: req.schema,
              maxOutputTokens: req.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
            },
          }),
          signal: controller.signal,
        });

        if (response.status === 429) {
          throw new LlmRateLimitError();
        }

        if (!response.ok) {
          let detail = '';
          try {
            const errBody = await response.text();
            if (errBody.trim().length > 0) {
              try {
                const parsedErr = JSON.parse(errBody) as {
                  error?: { message?: unknown };
                };
                if (typeof parsedErr?.error?.message === 'string') {
                  detail = parsedErr.error.message;
                }
              } catch {
                detail = errBody.trim().slice(0, 300);
              }
            }
          } catch {
            detail = '';
          }
          // Defensive: never leak the API key in error messages.
          const safeDetail = apiKey ? detail.split(apiKey).join('[REDACTED]') : detail;
          throw new LlmHttpError(
            response.status,
            safeDetail
              ? `Gemini API returned HTTP ${response.status}: ${safeDetail}`
              : `Gemini API returned HTTP ${response.status}.`,
          );
        }

        let responseBodyText: string;
        try {
          responseBodyText = await response.text();
        } catch {
          throw new LlmParseError('Failed to read response body.');
        }

        let payload: GeminiResponsePayload;
        try {
          payload = JSON.parse(responseBodyText) as GeminiResponsePayload;
        } catch {
          throw new LlmParseError(
            'Response body was not valid JSON.',
            responseBodyText,
          );
        }

        const firstCandidate = payload.candidates?.[0];
        if (firstCandidate?.finishReason === 'MAX_TOKENS') {
          const partialText = firstCandidate.content?.parts?.find(
            (part) => part.thought !== true && typeof part.text === 'string',
          )?.text;
          throw new LlmParseError(
            'Response truncated (MAX_TOKENS)',
            partialText ?? responseBodyText,
          );
        }

        const textPart = firstCandidate?.content?.parts?.find(
          (part) => part.thought !== true && typeof part.text === 'string',
        );
        if (!textPart || typeof textPart.text !== 'string') {
          throw new LlmParseError(
            'No text part in response',
            responseBodyText,
          );
        }

        const rawText = textPart.text;
        if (rawText.trim().length === 0) {
          throw new LlmParseError(
            'Model response did not contain JSON text.',
            rawText,
          );
        }

        try {
          return JSON.parse(rawText) as unknown;
        } catch {
          throw new LlmParseError(
            'Model output text was not valid JSON.',
            rawText,
          );
        }
      } catch (err) {
        if (timedOut) {
          throw new LlmTimeoutError();
        }
        throw err;
      } finally {
        globalThis.clearTimeout(timer);
        if (req.signal) {
          req.signal.removeEventListener('abort', onExternalAbort);
        }
      }
    },
  };
}
