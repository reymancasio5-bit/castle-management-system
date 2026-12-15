"use client";

import { useId, useState, type FormEvent } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useCastle } from "@/components/castle-context";
import { taskInputSchema, type Task, type TaskInput } from "@/lib/domain";
import { Drawer } from "./elements";
import { accessibleProjects, localDay, taskPriorities, taskStatuses } from "./work-logic";

export function TaskForm({ task, projectId, assigneeId, onClose, defaults, groupId }: { defaults?: Partial<TaskInput>; groupId?:string; task?: Task; projectId?: string; assigneeId?: string; onClose: () => void }) {
  const { workspace, employee, role, mutate } = useCastle();
  const projects = accessibleProjects(workspace.projects, role, employee.id);
  const [error, setError] = useState("");
  const formId = useId();
  const { register, handleSubmit, setError: markInvalid, formState: { errors, isSubmitting } } = useForm<TaskInput>({
    resolver: zodResolver(taskInputSchema),
    defaultValues: task ? { title: task.title, description: task.description, projectId: task.projectId, assigneeId: task.assigneeId, priority: task.priority, dueDate: task.dueDate, effort: task.effort, status: task.status } : {
      title: "", description: "", projectId: projectId ?? projects[0]?.id ?? "", assigneeId: assigneeId ?? employee.id, priority: "Medium", dueDate: localDay(), effort: 1, status: "To Do", ...defaults,
    },
  });
  const people = role === "Employee" ? [employee] : workspace.employees;
  const statuses = role !== "Employee" ? taskStatuses : task?.status === "In Review" ? [task.status] : taskStatuses.filter(status => status === task?.status || !["In Review", "Done"].includes(status));
  const submit = handleSubmit(async input => {
    setError("");
    if (!people.some(person => person.id === input.assigneeId)) {
      markInvalid("assigneeId", { message: "Choose a workspace member." });
      return;
    }
    try {
      await mutate(task ? { type: "updateTask", taskId: task.id, input } : { type: "createTask", input, groupId }, task ? "Task updated" : "Task created");
      onClose();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save the task."); }
  });
  const field = (name: keyof TaskInput, label: string) => ({
    "aria-label": label,
    "aria-invalid": Boolean(errors[name]),
    "aria-describedby": errors[name] ? `${formId}-${name}-error` : undefined,
  });
  const message = (name: keyof TaskInput) => errors[name]?.message ? <small id={`${formId}-${name}-error`} role="alert" className="cw-field-error">{errors[name]?.message}</small> : null;
  return <Drawer title={task ? "Edit task" : "Create a task"} label="Task editor" onClose={onClose} compact>
    <form className="cw-form" noValidate onSubmit={(event: FormEvent<HTMLFormElement>) => void submit(event)}>
      <label className="cw-field"><span>Title</span><input autoFocus maxLength={180} placeholder="What needs to be done?" {...field("title","Title")} {...register("title")}/>{message("title")}</label>
      <label className="cw-field"><span>Description</span><textarea rows={3} placeholder="Describe the expected result" {...field("description","Description")} {...register("description")}/>{message("description")}</label>
      <div className="cw-field-grid"><label className="cw-field"><span>Project</span><select {...field("projectId","Project")} {...register("projectId")}>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>{message("projectId")}</label>
      <label className="cw-field"><span>Assignee</span><select {...field("assigneeId","Assignee")} {...register("assigneeId")}>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>{message("assigneeId")}</label>
      <label className="cw-field"><span>Priority</span><select {...field("priority","Priority")} {...register("priority")}>{taskPriorities.map(p => <option key={p}>{p}</option>)}</select>{message("priority")}</label>
      <label className="cw-field"><span>Status</span><select {...field("status","Status")} {...register("status")}>{statuses.map(s => <option key={s}>{s}</option>)}</select>{message("status")}</label>
      <label className="cw-field"><span>Due date</span><input type="date" {...field("dueDate","Due date")} {...register("dueDate")}/>{message("dueDate")}</label>
      <label className="cw-field"><span>Estimated hours</span><input type="number" step="0.5" min="0.5" {...field("effort","Estimated hours")} {...register("effort", { valueAsNumber: true })}/>{message("effort")}</label></div>
      {error && <p className="cw-error" role="alert">{error}</p>}
      <div className="cw-actions"><button className="cw-btn" type="button" onClick={onClose}>Cancel</button><button className="cw-btn cw-primary" disabled={isSubmitting} type="submit">{isSubmitting ? "Saving…" : task ? "Save changes" : "Create task"}</button></div>
    </form>
  </Drawer>;
}
