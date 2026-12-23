"use client";

import { pageRole } from "@/lib/page-access";

import { FontAwesomeIcon as Icon } from "@fortawesome/react-fontawesome";
import { faArrowDownWideShort, faEyeSlash, faFilter, faLayerGroup, faUser, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useCastle } from "../castle-context";
import { isActiveMember } from "@/lib/teams";
import { accessibleProjects,deadlineFilters,noProjectLabel,taskPriorities,taskStatuses } from "../work/work-logic";
import { Menu } from "./ui";
import { operators } from "./query";
import type { BoardColumn, BoardKind, ViewSettings } from "./types";
import { noProjectFilter } from "./task-project";

type Props={kind:BoardKind;columns:BoardColumn[];settings:ViewSettings;change:(patch:Partial<ViewSettings>)=>void};
export function Filters({kind,columns,settings:s,change}:Props) {
  const {workspace,employee}=useCastle();
  const role=pageRole(employee,"work");
  const projects=accessibleProjects(workspace.projects,role,employee.id);
  const options=columns.map(c=><option key={c.id} value={c.id}>{c.name}</option>);
  const clear={rules:[],priority:"",status:"",deadline:"",project:"",any:false};
  return <>
    <Menu label="Person" icon={faUser} active={!!s.person}>{close=><>
      <button onClick={()=>{change({person:""});close();}}>Everyone</button>
      {workspace.employees.filter(isActiveMember).map(person=><button key={person.id} aria-pressed={s.person===person.id} onClick={()=>{change({person:person.id});close();}}>
        <span className="bd-initials" style={{background:person.color}}>{person.initials}</span>{person.name}
      </button>)}
    </>}</Menu>
    <Menu label="Filter" icon={faFilter} active={!!(s.priority||s.project||s.status||s.deadline||s.rules.length)}>{()=> <div className="bd-filters">
      <div className="bd-between"><strong>Filter {kind}</strong><button onClick={()=>change(clear)}>Clear Filters</button></div>
      <div className="bd-filter-grid">
        <label>Status<select value={s.status} onChange={e=>change({status:e.target.value})}><option value="">All Statuses</option>{taskStatuses.map(x=><option key={x}>{x}</option>)}</select></label>
        <label>Priority<select value={s.priority} onChange={e=>change({priority:e.target.value})}><option value="">All Priorities</option>{taskPriorities.map(x=><option key={x}>{x}</option>)}</select></label>
        <label>Deadline<select value={s.deadline} onChange={e=>change({deadline:e.target.value})}><option value="">Any Deadline</option>{deadlineFilters.map(x=><option key={x}>{x}</option>)}</select></label>
        {kind==="tasks" && <label>Project<select value={s.project} onChange={e=>change({project:e.target.value})}>
          <option value="">All Projects</option>
          <option value={noProjectFilter}>{noProjectLabel}</option>
          {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>}
      </div>
      {s.rules.length>1 && <select aria-label="Combine conditions" value={s.any?"any":"all"} onChange={e=>change({any:e.target.value==="any"})}><option value="all">All Conditions</option><option value="any">Any Condition</option></select>}
      {s.rules.map((rule,i)=>{
        function update(patch:Partial<typeof rule>){change({rules:s.rules.map((r,j)=>j===i?{...r,...patch}:r)});}
        return <div key={i} className="bd-condition">
          <select aria-label="Filter column" value={rule.key} onChange={e=>update({key:e.target.value})}>{options}</select>
          <select aria-label="Operator" value={rule.op} onChange={e=>update({op:e.target.value})}>{operators.map(op=><option key={op}>{op}</option>)}</select>
          {!rule.op.endsWith("empty") && <input aria-label="Filter value" placeholder="Value" value={rule.value} onChange={e=>update({value:e.target.value})}/>}
          <button aria-label="Remove condition" onClick={()=>change({rules:s.rules.filter((_,j)=>j!==i)})}><Icon icon={faXmark}/></button>
        </div>;
      })}
      <button onClick={()=>change({rules:[...s.rules,{key:"name",op:"contains",value:""}]})}>+ Add condition</button>
    </div>}</Menu>
    <Menu label="Sort" icon={faArrowDownWideShort} active={!!s.sort.length}>{()=> <div className="bd-sorts">
      <div className="bd-between"><strong>Sort By</strong><button onClick={()=>change({sort:[]})}>Clear Sort</button></div>
      {s.sort.map((rule,i)=>{
        const update=(patch:Partial<typeof rule>)=>change({sort:s.sort.map((r,j)=>i===j?{...r,...patch}:r)});
        return <div key={i} className="bd-condition">
          <select aria-label="Sort column" value={rule.key} onChange={e=>update({key:e.target.value})}>{options}</select>
          <select aria-label="Direction" value={rule.desc?"desc":"asc"} onChange={e=>update({desc:e.target.value==="desc"})}><option value="asc">Ascending</option><option value="desc">Descending</option></select>
          <button aria-label="Remove sort" onClick={()=>change({sort:s.sort.filter((_,j)=>j!==i)})}><Icon icon={faXmark}/></button>
        </div>;
      })}
      {columns.some(c=>!s.sort.some(r=>r.key===c.id)) && <button onClick={()=>change({sort:[...s.sort,{key:columns.find(c=>!s.sort.some(r=>r.key===c.id))!.id,desc:false}]})}>+ Add sort</button>}
    </div>}</Menu>
    <Menu label="Hide" icon={faEyeSlash} active={!!s.hidden.length}>{()=> <>
      <button onClick={()=>change({hidden:[]})}>Show All Columns</button>
      {columns.slice(1).map(c=><label className="bd-check" key={c.id}><input type="checkbox" checked={!s.hidden.includes(c.id)} onChange={e=>change({hidden:e.target.checked?s.hidden.filter(id=>id!==c.id):[...s.hidden,c.id]})}/>{c.name}</label>)}
    </>}</Menu>
    <Menu label="Group By" icon={faLayerGroup} active={s.groupBy!=="status"}>{close=><>
      {[{id:"manual",name:"Board groups"},{id:"none",name:"No grouping"},...columns].map(c=>
        <button key={c.id} aria-pressed={c.id===s.groupBy} onClick={()=>{change({groupBy:c.id});close();}}>{c.name}</button>)}
    </>}</Menu>
  </>;
}
