import { z } from "zod";

const candidate = z.strictObject({
  candidate: z.string().max(2048),
  sdpMid: z.string().max(128).nullish(),
  sdpMLineIndex: z.number().int().min(0).max(65535).nullish(),
  usernameFragment: z.string().max(256).nullish(),
});
const client = { id: z.uuid(), tab: z.uuid() };
export const callRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("start"), conversationId: z.uuid(), video: z.boolean(), tab: z.uuid() }),
  z.strictObject({ type: z.literal("accept"), ...client }),
  z.strictObject({ type: z.literal("decline"), id: z.uuid() }),
  z.strictObject({ type: z.literal("end"), ...client }),
  z.strictObject({
    type: z.literal("sync"), ...client, received: z.number().int().min(0).max(96),
    needDescription: z.boolean(), camera: z.boolean(),
    description: z.string().startsWith("v=0").max(65536).optional(),
    candidates: z.array(candidate).max(96).optional(),
  }),
]);
export type CallRequest = z.infer<typeof callRequest>;
export type CallInfo = {
  id: string;
  conversationId: string;
  video: boolean;
  expiresAt: string;
  peer: { id: string; name: string; initials: string; color: string };
};
export type CallSetup = { call: CallInfo; iceServers: RTCIceServer[]; offer?: string };
export type CallSync = {
  state: "ringing" | "active" | "declined" | "ended" | "expired";
  description?: string;
  candidates: RTCIceCandidateInit[];
  camera: boolean;
};
