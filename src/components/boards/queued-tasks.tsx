import { useState } from "react";
import { ArrowUpRight, Clock3 } from "lucide-react";
import { pendingAssigneeName, renderAutomationText } from "@/lib/board-automations";
import { useCastle } from "../castle-context";
import { updatesHash } from "../work/update-data";
import { Modal } from "./ui";
import s from "./standalone-automations.module.css";

export function QueuedTasks() {
  const { workspace } = useCastle();
  const [open, setOpen] = useState(false);
  const boards = workspace.boards.standalone ?? [];
  const count = boards.reduce((n, board) => n + (board.queuedTasks?.length ?? 0), 0);
  if (!count) return null;
  return <>
    <button className="bd-tool is-on" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Clock3 size={15}/>Queued ({count})
    </button>
    {open && <Modal title="Queued tasks" onClose={() => setOpen(false)}>
      <p>These tasks will move to To Do when the invited assignee joins. Due dates start on that day.</p>
      {boards.map(board => {
        if (!board.queuedTasks?.length) return null;
        const rows = new Map(board.rows.map(row => [row.id, row]));
        return <section className={s.waiting} key={board.id}>
          <h3>{board.name}</h3>
          {board.queuedTasks.map((job, index) => {
            const action = board.automations?.find(rule => rule.id === job.ruleId)?.action;
            const row = rows.get(job.rowId);
            if (!row || action?.kind !== "task") return null;
            const title = renderAutomationText(action.title, board, row, job.value ?? "");
            return <div key={index}>
              {row.archived ? <span>{title}</span> :
                <a href={updatesHash("standalone", row.id, undefined, board.id)}>{title}<ArrowUpRight size={15}/></a>}
              <small>{pendingAssigneeName(action.recipientId, workspace)} · {action.priority} priority
                {row.archived && " · Restore the item before the assignee joins to keep this task."}</small>
            </div>;
          })}
        </section>;
      })}
    </Modal>}
  </>;
}
