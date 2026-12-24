import { z } from "zod";
import { notificationSchema, type Notification } from "./domain";

const id = z.string().trim().min(1).max(120);
const alertId = z.string().trim().min(1).max(240);
export const alertActionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("markAlert"), viewerId: id, id: alertId, read: z.boolean() }),
  z.strictObject({ type: z.literal("markAllAlerts"), viewerId: id }),
]);
export type AlertAction = z.infer<typeof alertActionSchema>;
export const alertResponse = z.object({
  viewerId: id, alerts: z.array(notificationSchema.extend({ id: alertId, listingId: id, kind: z.literal("Reminder") })),
});

// Rebuild the receipts from currently actionable reminders. A resolved incident
// disappears, and a new escalation with a different ID starts unread.
export function applyAlertReads(
  items: Notification[], viewerId: string, previous: string[], action?: AlertAction, key = (id: string) => id,
) {
  const seen = new Set(previous);
  const reads: string[] = [];
  const change = action?.viewerId === viewerId ? action : undefined;
  const alerts = items.filter(item => item.listingId && item.recipientId === viewerId).map(item => {
    const token = key(item.id);
    const read = change?.type === "markAllAlerts" ||
      (change?.id === item.id ? change.read : seen.has(token));
    if (read) reads.push(token);
    return { ...item, read };
  });
  return { alerts, reads: reads.slice(-4096) };
}
