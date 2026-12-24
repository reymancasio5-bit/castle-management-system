import { aiResponse, type AiRequest, type ChatTurn } from "./ai";
import { requestJson } from "./api";
import { CastleError } from "./domain";

async function send(request: AiRequest, signal: AbortSignal) {
  const parsed = aiResponse.safeParse(await requestJson("/api/ai", request, signal));
  if (!parsed.success) throw new CastleError("The assistant could not answer. Please retry.", "INVALID_RESPONSE", 502);
  return parsed.data.text;
}

export function askAssistant(message: string, history: ChatTurn[], signal: AbortSignal) {
  return send({ type: "chat", message, history: history.slice(-6) }, signal);
}

export function analyzeListing(id: string, version: number, signal: AbortSignal) {
  return send({ type: "listing", id, version }, signal);
}

export function analyzeAttachment(id: string, fileId: string, signal: AbortSignal) {
  return send({ type: "attachment", id, fileId }, signal);
}
