import { z } from "zod";
import { CastleError } from "../domain";

// Only use provider fields for comparisons. Messages, IDs and raw errors can contain secrets.
const reason = z.object({ code: z.string().nullish(), type: z.string().nullish() });

export function providerFailure(status: number, error: unknown, attachment = false) {
  const detail = reason.safeParse(error).data;
  const code = detail?.code;
  if (code === "invalid_api_key" || status === 401) {
    return new CastleError("OpenAI rejected authentication. Ask an administrator to check the API key and project access.", "AI_AUTH_FAILED", 502);
  }
  if (code === "model_not_found" || code === "model_not_available") {
    return new CastleError("The OpenAI project cannot use the configured model. Check model access for GPT-5.4 mini.", "AI_MODEL_UNAVAILABLE", 502);
  }
  if (status === 403 || code === "insufficient_permissions") {
    return new CastleError("OpenAI denied access. Check the project and API key permissions for creating Responses.", "AI_ACCESS_DENIED", 502);
  }
  if (code === "credit_balance_exhausted") {
    return new CastleError("The OpenAI API credit balance is exhausted. Ask an administrator to check API billing.", "AI_CREDITS", 503);
  }
  if (code && ["project_spend_limit_exceeded", "organization_spend_limit_exceeded", "api_key_spend_limit_exceeded",
    "organization_usage_limit_exceeded", "billing_hard_limit_reached"].includes(code)) {
    return new CastleError("OpenAI reported a spending or usage limit. Ask an administrator to review the API limits.", "AI_USAGE_LIMIT", 503);
  }
  if (code === "insufficient_quota" || detail?.type === "insufficient_quota" || status === 402) {
    return new CastleError("OpenAI API quota is unavailable. Ask an administrator to check billing, credits and usage limits.", "AI_QUOTA", 503);
  }
  if (status === 429 || code === "rate_limit_exceeded") {
    return new CastleError("OpenAI is limiting requests. Wait a minute and try again.", "AI_RATE_LIMIT", 429);
  }
  if (attachment && (code === "context_length_exceeded" || status === 413)) {
    return new CastleError("This file is too long for analysis. Split it into smaller files and try again.", "AI_FILE_TOO_LONG", 422);
  }
  if (attachment && (status === 400 || status === 422)) {
    return new CastleError("OpenAI could not read this file. Try an unprotected PDF or a text export.", "AI_UNREADABLE_FILE", 422);
  }
  if (status === 400 || status === 422) {
    return new CastleError("OpenAI rejected the request format. Ask an administrator to check the model settings.", "AI_REQUEST_REJECTED", 502);
  }
  if (status === 408 || status === 504) {
    return new CastleError("OpenAI took too long to respond. Please try again.", "AI_TIMEOUT", 504);
  }
  return new CastleError("The OpenAI service is unavailable. Please try again later.", "AI_UNAVAILABLE", 502);
}
