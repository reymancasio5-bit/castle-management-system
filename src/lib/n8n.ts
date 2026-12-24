import { z } from "zod";
import { requestJson } from "./api";
import { CastleError } from "./domain";

export const n8nCommand = z.union([
  z.strictObject({ type: z.enum(["connect", "assign", "rotate"]), assigneeId: z.string().trim().min(1).max(120) }),
  z.strictObject({ type: z.literal("disconnect") }),
]);

const settings = z.strictObject({
  configured: z.boolean(),
  assigneeId: z.string(),
  people: z.array(z.strictObject({ id: z.string(), name: z.string() })),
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
