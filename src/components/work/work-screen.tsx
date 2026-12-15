"use client";

import { Board } from "../boards/board";
import type { BoardKind } from "../boards/types";

export function WorkScreen({kind="tasks"}:{kind?:BoardKind}) {
  return <Board kind={kind}/>;
}
