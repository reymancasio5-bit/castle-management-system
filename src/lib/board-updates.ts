import { CastleError, hasMention, standaloneUpdateId, type Attachment, type Command, type Employee,
  type StandaloneBoard, type StandaloneRow, type Workspace } from "./domain";
import { hasPage } from "./page-access";

type Message = NonNullable<StandaloneRow["updates"]>[number];
type UpdateCommand = Extract<Command,{type:"postUpdate"|"toggleUpdateLike"|"seeUpdates"}>;

export function recordBoardActivity(row:StandaloneRow, actorId:string, createdAt:string, text:string) {
  (row.activity ??= []).unshift({id:crypto.randomUUID(),actorId,createdAt,text});
}

export function postBoardUpdate(state:Workspace, board:StandaloneBoard, row:StandaloneRow, actor:Employee,
  createdAt:string, body:string, parentIndex?:number, attachments?:Attachment[]) {
  if (row.archived) throw new CastleError("Restore the archived item before editing it.", "ARCHIVED", 409);
  const posts = row.updates ??= [];
  if (posts.length>=1000) throw new CastleError("This item already has 1,000 updates.", "UPDATE_LIMIT");
  if (parentIndex!==undefined && (!posts[parentIndex] || posts[parentIndex].parentIndex!==undefined)) {
    throw new CastleError("Choose an existing top-level update to reply to.", "INVALID_PARENT");
  }
  const id = crypto.randomUUID();
  posts.push({id,body,createdAt,authorId:actor.id,authorName:actor.name,
    ...(parentIndex===undefined ? {seenBy:[actor.id]} : {parentIndex}), ...(attachments ? {attachments} : {})});
  recordBoardActivity(row,actor.id,createdAt,parentIndex===undefined ? "Posted an update." : "Replied to an update.");
  if (!body.includes("@")) return;
  const updateId = parentIndex===undefined ? id : standaloneUpdateId(posts[parentIndex],parentIndex);
  for (const person of state.employees) {
    if (person.id===actor.id || !hasPage(person,"board") || !hasMention(body,person)) continue;
    state.notifications.unshift({
      id:crypto.randomUUID(),recipientId:person.id,kind:"Mention",createdAt,read:false,
      title:actor.name.slice(0,165).replace(/[\uD800-\uDBFF]$/,"")+" mentioned you",
      body:(board.name+" · "+row.cells.name).slice(0,8000).replace(/[\uD800-\uDBFF]$/,""),
      boardId:board.id,rowId:row.id,updateId,
    });
  }
}

// Feedback is an independent operation on a post. Merely reading the panel
// must not invalidate another member's item editing session.
export function changeBoardDiscussion(state:Workspace,actor:Employee,command:UpdateCommand,now:string,attachments?:Attachment[]) {
  const board = state.boards.standalone?.find(b=>b.id===command.boardId);
  const row = board?.rows.find(r=>r.id===command.rowId);
  if (!hasPage(actor,"board") || !board || !row) throw new CastleError("Board item could not be found.", "NOT_FOUND",404);
  if (row.archived) throw new CastleError("Restore the archived item before editing it.", "ARCHIVED",409);
  const roots = new Map<string,{message:Message;index:number}>();
  row.updates?.forEach((message,index)=>{
    if(message.parentIndex===undefined) roots.set(standaloneUpdateId(message,index),{message,index});
  });
  function root(id:string) {
    const post = roots.get(id);
    if (!post) throw new CastleError("Update could not be found.", "NOT_FOUND",404);
    return post;
  }
  if (command.type==="postUpdate") {
    const index = command.parentId ? root(command.parentId).index : undefined;
    postBoardUpdate(state,board,row,actor,now,command.body,index,attachments);
    board.revision = (board.revision ?? 0)+1;
  } else if (command.type==="toggleUpdateLike") {
    const {message} = root(command.updateId);
    const likes = message.likedBy ?? [];
    message.likedBy = likes.includes(actor.id) ? likes.filter(id=>id!==actor.id) : [...likes,actor.id];
  } else {
    for (const id of new Set(command.updateIds)) {
      const readers = root(id).message.seenBy ??= [];
      if (!readers.includes(actor.id)) readers.push(actor.id);
    }
  }
}
