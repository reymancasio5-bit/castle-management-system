import { z } from "zod";
import { requestJson } from "./api";
import { CastleError } from "./domain";

export const n8nCommand = z.strictObject({ type: z.enum(["connect", "rotate", "disconnect"]) });

const settings = z.strictObject({
  configured: z.boolean(),
  lastReceivedAt: z.iso.datetime().nullable(),
  key: z.string().min(1).optional(),
});
export type N8nCommand = z.infer<typeof n8nCommand>;
export type N8nSettings = z.infer<typeof settings>;

export async function n8nSettings(command?: N8nCommand, signal?: AbortSignal): Promise<N8nSettings> {
  const result = settings.safeParse(await requestJson("/api/integrations/n8n", command, signal));
  if (!result.success) throw new CastleError("Could not confirm the integration settings.", "INVALID_RESPONSE", 502);
  return result.data;
}
