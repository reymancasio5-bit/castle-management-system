"use client";

import { useMemo } from "react";
import { useCastle } from "../castle-context";
import { Drawer, Empty } from "../work/elements";
import { standaloneFeed, type Feed } from "../work/update-data";
import { useUpdateControls } from "../work/updates";

type BoardPanelProps = {boardId:string; rowId:string; updateId?:string; onClose:()=>void};

export function BoardUpdatesPanel({boardId,rowId,updateId,onClose}: BoardPanelProps) {
  const {workspace,employee} = useCastle();
  const feed = useMemo(()=>standaloneFeed(workspace,employee,boardId,rowId),[workspace,employee,boardId,rowId]);
  if (!feed) return <Drawer label="updates" title="Updates Unavailable" onClose={onClose}>
    <Empty title="This board item is no longer available."/>
  </Drawer>;
  return <BoardConversation key={JSON.stringify([employee.id,boardId,rowId])} feed={feed} updateId={updateId} onClose={onClose}/>;
}

function BoardConversation({feed,updateId,onClose}: {feed:Feed; updateId?:string; onClose:()=>void}) {
  const {header,body,className} = useUpdateControls(feed,updateId);
  return <Drawer label="updates" title={feed.title} onClose={onClose} renderHeader={header} className={className}>
    {body}
  </Drawer>;
}
