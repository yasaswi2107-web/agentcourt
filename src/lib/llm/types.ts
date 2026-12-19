/**
 * Provider-agnostic LLM JSON request/response interfaces and typed errors.
 * No API keys should ever appear in error messages or logs.
 */
export interface LlmRequest {
  system: string;
  user: string;
  schema: object;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}

export interface LlmClient {
  generateJson(req: LlmRequest): Promise<unknown>;
}

export class LlmRateLimitError extends Error {
  constructor(message = 'Rate limit exceeded (HTTP 429).') {
    super(message);
    this.name = 'LlmRateLimitError';
  }
}

export class LlmHttpError extends Error {
  readonly status: number;

  constructor(status: number, message?: string) {
    super(message ?? `LLM request failed with HTTP ${status}.`);
    this.name = 'LlmHttpError';
    this.status = status;
  }
}

export class LlmTimeoutError extends Error {
  constructor(message = 'LLM request timed out.') {
    super(message);
    this.name = 'LlmTimeoutError';
  }
}

export class LlmParseError extends Error {
  readonly rawResponseText?: string;

  constructor(
    message = 'LLM response could not be parsed as valid JSON.',
    rawResponseText?: string,
  ) {
    super(message);
    this.name = 'LlmParseError';
    if (rawResponseText !== undefined) {
      this.rawResponseText = rawResponseText.slice(0, 500);
    }
  }
}
