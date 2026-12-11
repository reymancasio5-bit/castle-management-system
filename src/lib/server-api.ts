import "server-only";
import type { NextRequest } from "next/server";
import * as gateway from "./gateway";

function configuration(): gateway.GatewayConfig {
  return { mode: process.env.CASTLE_DATA_MODE, baseUrl: process.env.CASTLE_API_BASE_URL };
}

export const readWorkspace = (request: NextRequest) => gateway.readWorkspace(request, configuration());
export const postCommand = (request: NextRequest) => gateway.postCommand(request, configuration());
