import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pageSize, type ChatCommand, type ChatMessage, type ChatPage, type ChatSync } from "../src/lib/messenger";
import { verifyCalls } from "./calls.integration";

// Called by the disposable PostgreSQL suite with three independent real sessions.
export async function verifyMessenger(origin: string, admin: string, member: string, manager: string) {
  const url = origin + "/api/messenger";
  function post(cookie: string, command: unknown, files?: File[], csrf = true) {
    const headers = new Headers({ origin, cookie });
    if (csrf) headers.set("X-Castle-Request", "workspace");
    const form = new FormData();
    if (files) {
      form.set("command", JSON.stringify(command));
      for (const file of files) form.append("files", file);
    } else headers.set("Content-Type", "application/json");
    return fetch(url, { method: "POST", headers, body: files ? form : JSON.stringify(command), redirect: "error" });
  }
  async function run<T = {ok: true}>(cookie: string, command: ChatCommand, files?: File[]): Promise<T> {
    const response = await post(cookie, command, files);
    assert.equal(response.status, 200, "Messenger " + command.type + " returned " + response.status);
    assert.match(response.headers.get("cache-control") ?? "", /private.*no-store/i);
    return response.json();
  }
  const sync = (cookie: string, conversationId?: string, version?: string, readThrough?: string) =>
    run<ChatSync>(cookie, { type: "sync", conversationId, version, readThrough });
  const start = (cookie: string, memberIds: string[], name?: string) =>
    run<{conversationId: string}>(cookie, { type: "start", memberIds, name });
  const send = (conversationId: string, body: string, replyTo?: string) =>
    ({ type: "send", conversationId, nonce: randomUUID(), body, replyTo } as const);
  const download = (cookie: string, fileId: string, inline = false) =>
    fetch(url + "/files?id=" + fileId + (inline ? "&inline=1" : ""), { headers: { cookie }, redirect: "error" });

  assert.equal((await post("", { type: "sync" })).status, 401);
  assert.equal((await post(member, { type: "sync" }, undefined, false)).status, 403);
  assert.equal((await post(member, { type: "sync", viewerId: "spoof" })).status, 400);
  const { viewerId: owner } = await sync(admin);
  const { viewerId: lead } = await sync(manager);
  const { viewerId: user, contacts } = await sync(member);
  for (const id of [owner, lead, user]) {
    const person = contacts.find(item => item.id === id);
    assert(person?.lastActive && !("email" in person) && !("password_hash" in person));
  }
  for (const memberIds of [[user], [lead, lead], [randomUUID()], [owner, lead]]) {
    assert.equal((await post(member, { type: "start", memberIds })).status, 400);
  }
  const [{ conversationId }, same] = await Promise.all([start(member, [lead]), start(manager, [user])]);
  assert.equal(same.conversationId, conversationId);
  const find = (state: ChatSync) => state.conversations.find(item => item.id === conversationId)!;
  assert.equal(find(await sync(admin)), undefined);
  for (const type of ["sync", "history", "typing", "preferences"]) {
    assert.equal((await post(admin, { type, conversationId })).status, 404);
  }
  assert.equal((await post(admin, send(conversationId, "private"))).status, 404);
  await run(member, { type: "preferences", conversationId, pinned: true, muted: true });
  const preference = find(await sync(member));
  assert(preference.pinned && preference.muted && preference.name === null);
  await run(member, { type: "typing", conversationId });
  const other = find(await sync(manager));
  assert(!other.pinned && !other.muted && other.typing.includes(user));

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const files = [new File([png], "Example.png"), new File(["<svg/>"], "fake.png", { type: "image/png" })];
  const upload = send(conversationId, "");
  assert.equal((await post(member, upload)).status, 400);
  assert.equal((await post(member, upload, files, false)).status, 403);
  assert.equal((await post(admin, upload, files)).status, 404);
  assert.equal((await post(member, upload, [...files, new File([], "empty.txt")])).status, 400);
  assert.equal(find(await sync(manager)).latest, null);
  const { message } = await run<{message: ChatMessage}>(member, upload, files);
  assert.deepEqual((await run<{message: ChatMessage}>(member, upload, files)).message, message);
  const messageId = message.id;
  const [image, fake] = message.files;
  assert.equal(image.mime, "image/png");
  assert.equal(image.size, png.byteLength);
  assert.equal((await download("", image.id)).status, 401);
  assert.equal((await download(admin, image.id, true)).status, 404);
  const inline = await download(manager, image.id, true);
  assert.equal(inline.headers.get("content-type"), "image/png");
  assert.match(inline.headers.get("cache-control") ?? "", /private.*no-store/i);
  assert.deepEqual(Buffer.from(await inline.arrayBuffer()), png);
  for (const response of [await download(member, image.id), await download(manager, fake.id, true)]) {
    assert.match(response.headers.get("content-disposition") ?? "", /^attachment/);
    assert.equal(response.headers.get("content-type"), "application/octet-stream");
  }
  const received = find(await sync(manager, conversationId));
  assert.equal(received.unread, 1);
  assert.equal(received.latest?.body, image.name);
  assert(!received.typing.includes(user));
  const seen = await sync(manager, conversationId, received.version, messageId);
  assert(!seen.page && !find(seen).unread);
  assert.equal(find(await sync(member)).readThrough[lead], messageId);
  const react = { type: "react", conversationId, messageId, emoji: "👍" } as const;
  await run(manager, react);
  const reacted = await sync(member, conversationId, received.version);
  assert.deepEqual(reacted.page?.messages[0].reactions, [{ emoji: react.emoji, memberIds: [lead] }]);
  await run(manager, react);
  assert.deepEqual((await sync(member, conversationId, find(reacted).version)).page?.messages[0].reactions, []);
  const edit = { type: "edit", conversationId, messageId, body: "New caption 100%" } as const;
  const remove = { type: "delete", conversationId, messageId } as const;
  for (const command of [edit, remove]) assert.equal((await post(manager, command)).status, 403);
  await run(member, edit);
  const reply = await run<{message: ChatMessage}>(manager, send(conversationId, "OK", messageId));
  assert.equal(reply.message.reply?.body, edit.body);
  const search = { type: "history", conversationId, search: "CAPTION 100%" } as const;
  assert.equal((await run<ChatPage>(manager, search)).messages[0].id, messageId);
  await run(member, remove);
  assert.equal((await download(manager, image.id)).status, 404);
  assert.equal((await run<ChatPage>(member, search)).messages.length, 0);
  const deleted = (await sync(manager, conversationId)).page!.messages;
  assert(deleted[0].deleted && !deleted[0].body && !deleted[0].files.length && deleted[1].reply?.deleted);
  assert(!JSON.stringify(deleted).includes(edit.body));

  const group = (await start(admin, [lead, user], "Launch")).conversationId;
  const room = (await sync(member)).conversations.find(item => item.id === group);
  assert(room?.name === "Launch" && room.memberIds.length === 3);
  assert.equal((await post(member, send(group, "Cross chat", reply.message.id))).status, 404);
  assert.equal((await post(member, { ...react, conversationId: group, messageId: reply.message.id })).status, 404);
  for (let i = 0; i <= pageSize; i++) await run(member, send(group, "Message " + i));
  const page = (await sync(manager, group)).page!;
  assert(page.hasMore && page.messages.length === pageSize);
  assert.equal(page.messages[0].body, "Message 1");
  assert.equal(page.messages.at(-1)?.body, "Message " + pageSize);
  const older = await run<ChatPage>(admin, { type: "history", conversationId: group, before: page.messages[0].id });
  assert(!older.hasMore && older.messages.length === 1 && older.messages[0].body === "Message 0");
  const latest = page.messages.at(-1)!.id;
  await sync(manager, group, undefined, latest);
  const stale = (await sync(manager, group, undefined, older.messages[0].id)).conversations.find(item => item.id === group)!;
  assert.equal(stale.readThrough[lead], latest);
  assert.equal(stale.unread, 0);
  const wrongChat = await sync(member, conversationId, undefined, latest);
  assert.equal(find(wrongChat).unread, 1, "A group receipt must not mark a private reply as read");
  console.log("Private and group chats, receipts, files, reactions, replies, deletion and pagination passed.");
  await verifyCalls(origin, admin, member, manager, conversationId, group);
}
