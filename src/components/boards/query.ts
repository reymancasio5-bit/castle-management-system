import { localDay } from "../work/work-logic";
import type { BoardRow, DisplayValue, ViewSettings, Filter } from "./types";
import { noProjectFilter } from "./task-project";

export const operators = ["contains","does not contain","is","is not","is empty","is not empty","greater than","less than"];

function matches(rule:Filter,raw:string) {
  const value=raw.trim().toLowerCase(), term=rule.value.trim().toLowerCase();
  switch(rule.op){
    case "contains": return value.includes(term);
    case "does not contain":return !value.includes(term);
    case "is":return value===term;
    case "is not":return value!==term;
    case "is empty":return !value;
    case "is not empty":return !!value;
    case "greater than":return !!value && compare(value,term)>0;
    case "less than":return !!value && compare(value,term)<0;
    default:return true;
  }
}
const collator = new Intl.Collator(undefined,{numeric:true,sensitivity:"base"});
function compare(a:string,b:string) {
  return a && b && Number.isFinite(+a) && Number.isFinite(+b) ? +a - +b : collator.compare(a,b);
}
export function selectRows(rows:BoardRow[],s:ViewSettings,keys:string[],display:DisplayValue) {
  const search=s.search.toLowerCase().trim();
  const today=localDay(), end=new Date();
  end.setDate(end.getDate()+7);
  const rules=s.rules.filter(r=>keys.includes(r.key));
  const filtered=rows.filter(row=>{
    const v=row.values;
    if(s.person && v.person!==s.person && !row.project?.memberIds.includes(s.person))return false;
    if(s.project && (v.project || noProjectFilter)!==s.project)return false;
    if(s.priority && v.priority!==s.priority || s.status && v.status!==s.status)return false;
    if(s.deadline==="Overdue" && (v.status==="Done" || v.date>=today))return false;
    if(s.deadline==="Due today" && v.date!==today)return false;
    if(s.deadline==="Next 7 days" && (v.date<today || v.date>localDay(end)))return false;
    if(search && ![...keys,"description"].some(key=>display(row,key).toLowerCase().includes(search)) && !row.task?.subtasks.some(sub=>sub.title.toLowerCase().includes(search)))return false;
    const test=(r:Filter)=>matches(r, r.key==="project" && r.op.endsWith("empty") ? v.project : display(row,r.key));
    return !rules.length || (s.any ? rules.some(test) : rules.every(test));
  });
  return filtered.sort((a,b)=>{
    for(const sort of s.sort){
      const order=compare(display(a,sort.key),display(b,sort.key));
      if(order)return sort.desc?-order:order;
    }
    return 0;
  });
}
