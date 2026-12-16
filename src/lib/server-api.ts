import "server-only";
import type { NextRequest } from "next/server";
import * as gateway from "./gateway";
import { postgresAuth, postgresWorkspace } from "./server/routes";

function configuration(): gateway.GatewayConfig {
  return { mode: process.env.CASTLE_DATA_MODE, baseUrl: process.env.CASTLE_API_BASE_URL };
}

export const readWorkspace = (request: NextRequest) => configuration().mode === "postgres"
  ? postgresWorkspace(request) : gateway.readWorkspace(request, configuration());
export const postCommand = (request: NextRequest) => configuration().mode === "postgres"
  ? postgresWorkspace(request) : gateway.postCommand(request, configuration());
export const postAuth = (request: NextRequest) => postgresAuth(request, configuration().mode);
