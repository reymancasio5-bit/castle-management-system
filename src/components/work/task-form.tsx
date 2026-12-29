"use client";

import { pageRole } from "@/lib/page-access";

import { useId, type FormEvent } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useCastle } from "@/components/castle-context";
import { AttachmentField, useAttachments } from "../attachment-field";
import { defaultProjectId, projectChoices } from "@/components/boards/task-project";
import { taskInputSchema, type Task, type TaskInput } from "@/lib/domain";
import { isActiveMember } from "@/lib/teams";
import { Drawer } from "./elements";
import { MemberOptions } from "./member-options";
import { accessibleProjects, localDay, noProjectLabel, taskPriorities, taskStatuses } from "./work-logic";

export function TaskForm({ task, projectId, assigneeId, onClose, defaults, groupId }: { defaults?: Partial<TaskInput>; groupId?:string; task?: Task; projectId?: string | null; assigneeId?: string; onClose: () => void }) {
  const { workspace, employee } = useCastle();
  const role = pageRole(employee, "work");
  const projects = accessibleProjects(workspace.projects, role, employee.id);
  const { locked, canDetach } = projectChoices(task, role, employee.id);
  const requestedProject = defaults?.projectId === undefined ? projectId : defaults.projectId;
  const people = role === "Employee" ? [employee] : workspace.employees;
  const requestedAssignee = defaults?.assigneeId ?? assigneeId;
  const draft = useAttachments();
  const formId = useId();
  const { control, register, handleSubmit, setError: markInvalid, formState: { errors, isSubmitting } } = useForm<TaskInput>({
    resolver: zodResolver(taskInputSchema),
    defaultValues: task ? { title: task.title, description: task.description, projectId: task.projectId, assigneeId: task.assigneeId, priority: task.priority, dueDate: task.dueDate, effort: task.effort, status: task.status } : {
      title: "", description: "", priority: "Medium", dueDate: localDay(), effort: 1, status: "To Do", ...defaults,
      projectId: defaultProjectId(projects, requestedProject),
      assigneeId: people.find(p => p.id === requestedAssignee && isActiveMember(p))?.id ?? employee.id,
    },
  });
  const statuses = role !== "Employee" ? taskStatuses : task?.status === "In Review" ? [task.status] : taskStatuses.filter(status => status === task?.status || !["In Review", "Done"].includes(status));
  const submit = handleSubmit(async input => {
    if (input.assigneeId !== task?.assigneeId && !people.some(person => person.id === input.assigneeId && isActiveMember(person))) {
      markInvalid("assigneeId", { message: "Choose an active workspace member." });
      return;
    }
    if (await draft.save(task ? { type: "updateTask", taskId: task.id, input } : { type: "createTask", input, groupId },
      task ? "Task updated" : "Task created")) onClose();
  });
  const field = (name: keyof TaskInput, label: string) => ({
    "aria-label": label,
    "aria-invalid": Boolean(errors[name]),
    "aria-describedby": errors[name] ? `${formId}-${name}-error` : undefined,
  });
  const message = (name: keyof TaskInput) => errors[name]?.message ? <small id={`${formId}-${name}-error`} role="alert" className="cw-field-error">{errors[name]?.message}</small> : null;
  return <Drawer title={task ? "Edit Task" : "Create A Task"} label="Task Editor" onClose={onClose} compact>
    <form className="cw-form" noValidate onSubmit={(event: FormEvent<HTMLFormElement>) => void submit(event)}>
      <label className="cw-field"><span>Title</span><input autoFocus maxLength={180} placeholder="What needs to be done?" {...field("title","Title")} {...register("title")}/>{message("title")}</label>
      <label className="cw-field"><span>Description</span><textarea rows={3} placeholder="Describe the expected result" {...field("description","Description")} {...register("description")}/>{message("description")}</label>
      <div className="cw-field-grid"><label className="cw-field"><span>Project</span>
        <Controller control={control} name="projectId" render={({field: project}) =>
          <select {...field("projectId","Project")} {...project} disabled={locked} value={project.value ?? ""}
            onChange={event => project.onChange(event.target.value || null)}>
            <option value="" disabled={!canDetach}>{noProjectLabel}</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>}/>
        {message("projectId")}</label>
      <label className="cw-field"><span>Assignee</span><select {...field("assigneeId","Assignee")} {...register("assigneeId")}>
        <MemberOptions people={people} currentId={task?.assigneeId}/>
      </select>{message("assigneeId")}</label>
      <label className="cw-field"><span>Priority</span><select {...field("priority","Priority")} {...register("priority")}>{taskPriorities.map(p => <option key={p}>{p}</option>)}</select>{message("priority")}</label>
      <label className="cw-field"><span>Status</span><select {...field("status","Status")} {...register("status")}>{statuses.map(s => <option key={s}>{s}</option>)}</select>{message("status")}</label>
      <label className="cw-field"><span>Due Date</span><input type="date" {...field("dueDate","Due date")} {...register("dueDate")}/>{message("dueDate")}</label>
      <label className="cw-field"><span>Estimated Hours</span><input type="number" step="0.5" min="0.5" {...field("effort","Estimated hours")} {...register("effort", { valueAsNumber: true })}/>{message("effort")}</label></div>
      <AttachmentField draft={draft} saved={task?.itemAttachments}/>
      {draft.error && <p className="cw-error" role="alert">{draft.error}</p>}
      <div className="cw-actions"><button className="cw-btn" type="button" disabled={isSubmitting} onClick={onClose}>Cancel</button><button className="cw-btn cw-primary" disabled={isSubmitting} type="submit">{isSubmitting ? "Saving…" : task ? "Save Changes" : "Create Task"}</button></div>
    </form>
  </Drawer>;
}
