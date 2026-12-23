"use client";

import { useMemo, useState } from "react";
import { useCastle } from "@/components/castle-context";
import { Empty, FilterSelect } from "./elements";
import { canDiscuss } from "./work-logic";
import { Updates } from "./updates";
import { updateFeed } from "./update-data";
import s from "./updates.module.css";

export function DiscussionsScreen({section}: {section?:string}) {
  return <DiscussionList key={section} section={section}/>;
}

function DiscussionList({section=""}: {section?:string}) {
  const {workspace,employee} = useCastle();
  const projects = workspace.projects.filter(p=>canDiscuss(p,employee));
  const [linked, search] = section.split("?");
  const [selected,setSelected] = useState(()=>{
    try { return decodeURIComponent(linked); } catch { return ""; }
  });
  const updateId = new URLSearchParams(search).get("update") ?? undefined;
  const projectId = projects.find(p=>p.id===selected)?.id ?? projects[0]?.id;
  const feed = useMemo(()=>projectId ? updateFeed(workspace,employee,"projects",projectId) : undefined,[workspace,employee,projectId]);
  return <section className={"cw-ui "+s.page}>
    <header><h1>Discussions</h1>
      {feed && <FilterSelect label="Project" value={feed.rowId} onChange={setSelected} options={projects}/>}
    </header>
    {feed ? <Updates key={feed.rowId} feed={feed} updateId={updateId}/> : <Empty title="No Project Discussions Available" message="When you join a project, its updates will appear here."/>}
  </section>;
}
