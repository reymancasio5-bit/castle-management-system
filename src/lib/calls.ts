import { z } from "zod";
import { chatGroupLimit } from "./messenger";
import type { RecordingNotice } from "./meeting-recording";

const candidate = z.strictObject({
  candidate: z.string().max(2048),
  sdpMid: z.string().max(128).nullish(),
  sdpMLineIndex: z.number().int().min(0).max(65535).nullish(),
  usernameFragment: z.string().max(256).nullish(),
});
const client = { id: z.uuid(), tab: z.uuid() };
const exchange = {
  received: z.number().int().min(0).max(96),
  needDescription: z.boolean(),
  description: z.string().startsWith("v=0").max(65536).optional(),
  candidates: z.array(candidate).max(96).optional(),
};
const peerSignal = z.strictObject({ participantId: z.uuid(), ...exchange });
export const callRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("start"), conversationId: z.uuid(), video: z.boolean(), tab: z.uuid() }),
  z.strictObject({ type: z.literal("accept"), ...client }),
  z.strictObject({ type: z.literal("decline"), id: z.uuid() }),
  z.strictObject({ type: z.literal("end"), ...client }),
  z.strictObject({
    type: z.literal("sync"), ...client, ...exchange, camera: z.boolean(), sharing: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal("startMeeting"), conversationId: z.uuid(), video: z.boolean(), tab: z.uuid() }),
  z.strictObject({
    type: z.literal("startRoom"), name: z.string().trim().min(1).max(80), video: z.boolean(), tab: z.uuid(),
    memberIds: z.array(z.string().min(1).max(120)).min(2).max(chatGroupLimit - 1),
  }),
  z.strictObject({ type: z.literal("joinMeeting"), ...client }),
  z.strictObject({ type: z.literal("declineMeeting"), id: z.uuid() }),
  z.strictObject({ type: z.literal("leaveMeeting"), ...client }),
  z.strictObject({
    type: z.literal("syncMeeting"), ...client, camera: z.boolean(), sharing: z.boolean(),
    peers: z.array(peerSignal).max(chatGroupLimit - 1).refine(
      peers => new Set(peers.map(peer => peer.participantId.toLowerCase())).size === peers.length,
      "Send one signal per participant.",
    ),
  }),
]);
export type CallRequest = z.infer<typeof callRequest>;
export type CallInfo = {
  id: string;
  conversationId: string | null;
  video: boolean;
  expiresAt: string;
  groupName?: string;
  peer: { id: string; name: string; initials: string; color: string };
};
export type CallSetup = { call: CallInfo; iceServers: RTCIceServer[]; offer?: string; participantId?: string };
export type CallSync = {
  recording?: RecordingNotice | null;
  state: "ringing" | "active" | "declined" | "ended" | "expired";
  description?: string;
  candidates: RTCIceCandidateInit[];
  camera: boolean;
  sharing?: boolean;
};
export type MeetingSync = {
  recording?: RecordingNotice | null;
  state: "ringing" | "active" | "declined" | "ended";
  peers: {
    participantId: string;
    peer: CallInfo["peer"];
    camera: boolean;
    sharing: boolean;
    description?: string;
    candidates: RTCIceCandidateInit[];
  }[];
};
