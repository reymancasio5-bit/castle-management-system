"use client";

import { useMemo, useState } from "react";
import { useCastle } from "@/components/castle-context";
import { Empty, FilterSelect } from "./elements";
import { accessibleProjects } from "./work-logic";
import { Updates } from "./updates";
import { updateFeed } from "./update-data";
import s from "./updates.module.css";

export function DiscussionsScreen() {
  const {workspace,role,employee} = useCastle();
  const projects = accessibleProjects(workspace.projects,role,employee.id);
  const [selected,setSelected] = useState("");
  const projectId = projects.find(p=>p.id===selected)?.id ?? projects[0]?.id;
  const feed = useMemo(()=>projectId ? updateFeed(workspace,employee,"projects",projectId) : undefined,[workspace,employee,projectId]);
  return <section className={"cw-ui "+s.page}>
    <header><h1>Discussions</h1>
      {feed && <FilterSelect label="Project" value={feed.rowId} onChange={setSelected} options={projects}/>}
    </header>
    {feed ? <Updates key={feed.rowId} feed={feed}/> : <Empty title="No project discussions available" message="When you join a project, its updates will appear here."/>}
  </section>;
}
