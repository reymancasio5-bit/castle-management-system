// Use the isolated, randomly named schema created by scripts/test-postgres.mjs.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect, type Page, type Locator } from "@playwright/test";
import type { ChatSync } from "../src/lib/messenger";
import { assertRecordingMail, startRecordingInbox } from "./recording-inbox";

const button = (root: Page | Locator, name: string) => root.getByRole("button", { name, exact: true });
const dock = (page: Page) => page.getByRole("complementary", { name: "Quick messages", exact: true });
const input = (page: Page) => dock(page).getByRole("textbox", { name: "Message", exact: true });
const messages = (page: Page) => dock(page).getByRole("article");
const article = (page: Page, text: string) => messages(page).filter({ hasText: text });
const directory = (page: Page) => dock(page).getByRole("region", { name: "Conversations", exact: true });
const call = (page: Page) => page.getByRole("region", { name: "Castle call" });
const pass = () => randomBytes(7).toString("hex");
const out = "test-results/messenger/";
let step = "checking the disposable database";
let recordingUploads = 0;

async function openMessages(page: Page, conversation?: string) {
  await button(page, "Quick messages").click();
  await button(dock(page), "Expand messages").click();
  if (conversation) await button(directory(page), "Open chat with " + conversation).click();
  await expect(page).toHaveURL(/#castle\/dashboard$/);
}

async function messageAction(item: Locator, action: string) {
  await item.hover();
  await button(item, action).click();
}

async function personalMessages(a: Page, b: Page) {
  step = "archiving sent and received messages";
  const sent = "Please verify the staging date.";
  const received = "Staging is on Friday.";
  await input(a).fill(sent);
  await input(a).press("Enter");
  await article(b, sent).waitFor();
  await input(b).fill(received);
  await input(b).press("Enter");
  await article(a, received).waitFor();
  for (const text of [sent, received]) {
    await messageAction(article(a, text), "Archive message");
    await article(a, text).waitFor({ state: "detached" });
  }
  await a.reload();
  await openMessages(a, "Jamie Lee");
  await button(a, "Preview castle.png").waitFor();
  for (const text of [sent, received]) await expect(article(a, text)).toHaveCount(0);
  await button(a, "Chat details").click();
  await button(a, "Archived messages").click();
  await article(a, sent).waitFor();
  await article(a, received).waitFor();
  step = "searching and restoring archived messages";
  await button(a, "Find messages").click();
  await a.getByLabel("Search this chat").fill("friday");
  await a.getByLabel("Search this chat").press("Enter");
  await expect(article(a, sent)).toHaveCount(0);
  await article(a, received).waitFor();
  await messageAction(article(a, received), "Restore message");
  await article(a, received).waitFor({ state: "detached" });
  await button(a, "Close search").click();
  await button(a, "Back To Chat").click();
  await article(a, received).waitFor();
  await expect(article(a, sent)).toHaveCount(0);
  await button(directory(a), "Archived").click();
  await button(directory(a), "View archived messages in Jamie Lee").click();
  await article(a, sent).hover();
  await a.screenshot({ path: out + "archive.png" });
  await messageAction(article(a, sent), "Restore message");
  await article(a, sent).waitFor({ state: "detached" });
  await button(a, "Back To Chat").click();
  await button(directory(a), "All").click();
  step = "deleting sent and received messages only for me";
  for (const text of [sent, received]) {
    await messageAction(article(a, text), "Delete Message");
    const dialog = a.getByRole("dialog");
    await button(dialog, "Delete For Me").waitFor();
    await expect(button(dialog, "Delete For Everyone")).toHaveCount(text === sent ? 1 : 0);
    await button(dialog, "Delete For Me").click();
    await dialog.waitFor({ state: "detached" });
    await article(a, text).waitFor({ state: "detached" });
  }
  await Promise.all([a.reload(), b.reload()]);
  await Promise.all([openMessages(a, "Jamie Lee"), openMessages(b, "Alex Reed")]);
  await button(a, "Preview castle.png").waitFor();
  for (const text of [sent, received]) {
    await expect(article(a, text)).toHaveCount(0);
    await article(b, text).waitFor();
  }
  step = "canceling deletion on a narrow screen";
  await messageAction(article(b, sent), "Delete Message");
  const cancel = button(b.getByRole("dialog"), "Cancel");
  await expect(cancel).toBeInViewport({ ratio: .99 });
  await b.screenshot({ path: out + "delete-mobile.png" });
  await cancel.click();
  await expect(article(b, sent)).toBeVisible();
  console.log("Personal message archive, search, restore and deletion passed.");
}

async function personalChat(a: Page, c: Page) {
  const group = button(directory(a), "Open chat with Listing team");
  const direct = button(directory(a), "Open chat with Jamie Lee");
  step = "archiving and unarchiving a group chat";
  await button(a, "Chat details").click();
  await button(a, "Archive chat").click();
  await group.waitFor({ state: "detached" });
  await a.reload();
  await openMessages(a);
  await direct.waitFor();
  await expect(group).toHaveCount(0);
  await button(directory(a), "Archived").click();
  await group.click();
  await article(a, "Handover item 40").waitFor();
  await button(a, "Chat details").click();
  await button(a, "Unarchive chat").click();
  await group.waitFor({ state: "detached" });
  await button(directory(a), "All").click();
  await group.click();
  step = "canceling chat deletion from the directory";
  await direct.hover();
  await button(directory(a), "Delete chat with Jamie Lee").click();
  await button(a.getByRole("dialog"), "Cancel").click();
  await expect(direct).toBeVisible();
  step = "deleting a chat for one participant";
  await button(a, "Chat details").click();
  await button(a, "Delete chat").click();
  await button(a.getByRole("dialog"), "Delete For Me").click();
  await a.getByRole("dialog").waitFor({ state: "detached" });
  await group.waitFor({ state: "detached" });
  await Promise.all([a.reload(), c.reload()]);
  await Promise.all([openMessages(a), openMessages(c, "Listing team")]);
  await direct.waitFor();
  await expect(group).toHaveCount(0);
  await button(directory(c), "Open chat with Listing team").waitFor();
  await article(c, "Handover item 40").waitFor();
  step = "receiving a new message after clearing conversation history";
  const update = "Handover complete.";
  await input(c).fill(update);
  await input(c).press("Enter");
  await group.click();
  await article(a, update).waitFor();
  await expect(messages(a)).toHaveCount(1);
  await expect(button(a, "Load Earlier Messages")).toHaveCount(0);
  await article(c, "Handover item 40").waitFor();
  console.log("Group chat archive, restore, personal deletion and new message delivery passed.");
}

async function waitForAudio(page: Page, count: number) {
  await page.waitForFunction(expected => {
    const tracks = [...document.querySelectorAll("audio")].flatMap(node =>
      !node.paused && node.srcObject instanceof MediaStream ? node.srcObject.getAudioTracks() : []);
    return tracks.length === expected && tracks.every(track => track.readyState === "live" && !track.muted);
  }, count);
}

async function connected(page: Page, peers = 1) {
  await call(page).getByText("Connected", { exact: true }).waitFor({ timeout: 28_000 });
  await waitForAudio(page, peers);
}

type MediaProbe = {
  tones: Set<BaseAudioContext>; display: MediaStreamTrack | null; deviceRequests: number;
  encoderStarts: number;
  cameraRequests: number; denyNextCamera?: boolean; cameras: MediaStreamTrack[]; microphones: MediaStreamTrack[];
};
declare global { interface Window { callProbe: MediaProbe } }

async function launch(workspace: Page, action: Locator) {
  const [tab] = await Promise.all([workspace.context().waitForEvent("page"), action.click()]);
  await tab.waitForURL(new URL("/call", workspace.url()).href);
  await tab.setViewportSize(workspace.viewportSize()!);
  assert(await tab.evaluate(() => window.opener === null));
  await expect(workspace).toHaveURL(/#castle\/dashboard$/);
  assert.equal(await workspace.locator("audio, video").count(), 0);
  return tab;
}

// Only replace the OS display picker. The video must travel through WebRTC to each receiver.
async function prepareCaller(page: Page) {
  await page.context().addInitScript(() => {
    if (location.pathname !== "/call") return;
    const probe: MediaProbe = {
      tones: new Set(), display: null, deviceRequests: 0, encoderStarts: 0, cameraRequests: 0, cameras: [], microphones: [],
    };
    const record = MediaRecorder.prototype.start;
    MediaRecorder.prototype.start = function(timeslice) {
      probe.encoderStarts++;
      record.call(this, timeslice);
    };
    const media = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      probe.deviceRequests++;
      if (constraints?.video) {
        probe.cameraRequests++;
        if (probe.denyNextCamera) {
          probe.denyNextCamera = false;
          throw new DOMException("Test camera permission denied", "NotAllowedError");
        }
      }
      const stream = await media(constraints);
      // Keep the original references so removing a live track from the stream cannot hide it.
      probe.cameras.push(...stream.getVideoTracks());
      probe.microphones.push(...stream.getAudioTracks());
      return stream;
    };
    const start = AudioScheduledSourceNode.prototype.start;
    AudioScheduledSourceNode.prototype.start = function(when) {
      probe.tones.add(this.context);
      start.call(this, when);
    };
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 270;
      const ctx = canvas.getContext("2d")!;
      const stream = canvas.captureStream(10);
      probe.display = stream.getVideoTracks()[0];
      const timer = setInterval(() => {
        if (!stream.active) return clearInterval(timer);
        ctx.fillStyle = "#ff00ff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.clearRect(0, 0, Date.now() % 48, 10);
      }, 100);
      return stream;
    };
    window.callProbe = probe;
  });
}

async function checkDevices(page: Page, cameras: MediaStreamTrackState[], requests = cameras.length) {
  const actual = await page.evaluate(() => ({
    requests: window.callProbe.cameraRequests,
    cameras: window.callProbe.cameras.map(track => track.readyState),
    microphones: window.callProbe.microphones.map(track => track.readyState),
  }));
  assert.deepEqual(actual, { requests, cameras, microphones: ["live"] });
}

async function remoteCameras(page: Page, count: number) {
  await page.waitForFunction(expected => {
    const videos = [...document.querySelectorAll<HTMLVideoElement>('video[aria-label="Remote camera"]')];
    return videos.length === expected && videos.every(video => video.videoWidth > 0 && video.readyState >= 2 &&
      video.srcObject instanceof MediaStream && video.srcObject.getVideoTracks().some(track => !track.muted));
  }, count);
}

async function sharedScreen(page: Page) {
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('video[aria-label="Shared screen"]');
    if (!video || video.readyState < 2) return false;
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.drawImage(video, 0, 0, 10, 10);
    const [red, green, blue] = ctx.getImageData(5, 5, 1, 1).data;
    return red > 180 && green < 80 && blue > 180;
  });
}

async function playRecording(page: Page, attachment: Buffer) {
  // Play the emailed bytes, not the live preview. A frame from the mock
  // presentation must survive encoding, the upload and MIME transport.
  const played = await page.evaluate(async ({ data, mime }) => {
    const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const video = document.createElement("video");
    video.muted = true;
    video.src = url;
    const ctx = document.createElement("canvas").getContext("2d")!;
    let playback: MediaStream | undefined;
    try {
      await Promise.race([video.play(), new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error("Recording playback timed out")), 10_000);
      })]);
      playback = (video as HTMLVideoElement & { captureStream(): MediaStream }).captureStream();
      for (let i = 0; i < 40; i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        if (video.currentTime < .2 || video.readyState < 2 || !playback.getAudioTracks().length) continue;
        ctx.drawImage(video, 0, 0, 10, 10);
        const [r, g, b] = ctx.getImageData(5, 5, 1, 1).data;
        if (r > 180 && g < 80 && b > 180) return true;
      }
      return false;
    } finally {
      playback?.getTracks().forEach(track => track.stop());
      video.pause();
      URL.revokeObjectURL(url);
    }
  }, { data: attachment.toString("base64"), mime: attachment.readUInt32BE() === 0x1a45dfa3 ? "video/webm" : "video/mp4" });
  assert(played, "The emailed recording must play with meeting audio and the shared screen");
}

type RecordingInbox = Awaited<ReturnType<typeof startRecordingInbox>>;

async function recordingActive(owner: Page, others: Page[], previousStarts = 0) {
  await Promise.all([owner, ...others].map(async page => {
    const panel = page.locator('[data-live="true"]').filter({ has: button(page, "Stop recording") });
    await expect(panel).toHaveText(/^Recording\s*Stop recording$/);
  }));
  await owner.waitForFunction(count => window.callProbe.encoderStarts > count, previousStarts);
  return owner.evaluate(() => window.callProbe.encoderStarts);
}

async function startRecording(owner: Page, others: Page[], inbox: RecordingInbox) {
  for (const page of [owner, ...others]) {
    assert.equal(await page.evaluate(() => window.callProbe.encoderStarts), 0);
    await expect(page.getByText("Recording", { exact: true })).toHaveCount(0);
  }
  assert.equal(inbox.messages.length, 0);
  await button(owner, "Record meeting").click();
  return recordingActive(owner, others);
}

const fourAttendees = ["Alex Reed", "Jamie Lee", "Morgan Davis", "Riley Chen"];
const accountEmail = (name: string) => name.split(" ")[0].toLowerCase() + "@castle.example";

async function checkRecipients(inbox: RecordingInbox, offset: number, ...rosters: string[][]) {
  const emails = [...new Set(rosters.flat())].map(accountEmail);
  await expect.poll(() => inbox.messages.length, { timeout: 30_000 }).toBe(offset + emails.length * rosters.length);
  return assertRecordingMail(inbox.messages.slice(offset), emails, rosters);
}

async function recordMeeting(host: Page, guests: Page[], inbox: RecordingInbox) {
  step = "starting a recording in one click with a visible indicator in every call tab";
  const everyone = [host, ...guests];
  const before = recordingUploads;
  await startRecording(host, guests, inbox);
  await host.screenshot({ path: out + "recording.png" });
  await guests[0].screenshot({ path: out + "recording-mobile.png" });
  await delay(4500); // Collect several seconds of real mixed media from the simulated devices.
  assert.equal(inbox.messages.length, 0);
  await button(host, "Stop recording").click();
  step = "checking inline summaries, playable recordings and transcripts for participants only";
  await host.getByText(/Recording emailed/i).first().waitFor({ timeout: 30_000 });
  const attachment = await checkRecipients(inbox, 0, fourAttendees);
  assert.equal(recordingUploads, before + 1);
  await playRecording(host, attachment);
  await Promise.all(everyone.map(async page => {
    await page.getByText("Recording", { exact: true }).waitFor({ state: "hidden" });
    await connected(page, 3);
    await checkDevices(page, ["live"]);
    await remoteCameras(page, 3);
  }));
  console.log("Four participants received inline AI summaries, playable recordings and speaker-labeled transcripts.");
}

async function fourPersonMeeting(workspace: Page, workspaces: Page[], sync: (page: Page) => Promise<ChatSync>,
  inbox: RecordingInbox) {
  step = "creating a four-person video meeting from the Messages toolbar";
  const conversations = async (page: Page) => (await sync(page)).conversations.map(chat => chat.id).sort();
  const original = await conversations(workspace);
  await button(dock(workspace), "New meeting").click();
  const dialog = workspace.getByRole("dialog", { name: "New meeting" });
  await dialog.getByLabel("Meeting name").fill("Weekly review");
  await button(dialog, "Video").click();
  await button(dialog, "Jamie Lee").click();
  await expect(button(dialog, "Start meeting")).toBeDisabled();
  await button(dialog, "Morgan Davis").click();
  await button(dialog, "Riley Chen").click();
  await expect(dialog).toContainText("4 people including you");
  // A fifth invitee never joins and must not receive the recording email.
  await button(dialog, "Taylor Kim").click();
  await dialog.screenshot({ path: out + "new-meeting.png" });
  const host = await launch(workspace, button(dialog, "Start meeting"));
  const guests = await Promise.all(workspaces.map(page => launch(page, button(call(page), "Join meeting"))));
  const everyone = [host, ...guests];
  await expect(workspace.getByRole("region", { name: "Conversation with Weekly review" })).toHaveCount(0);
  assert.deepEqual(await conversations(workspace), original);
  step = "checking audio and cameras for all four people";
  await Promise.all(everyone.map(async page => {
    await connected(page, 3);
    await expect(call(page)).toContainText("4 people");
    await remoteCameras(page, 3);
  }));
  step = "closing the host and a guest workspace while the four-person meeting stays live";
  await Promise.all([workspace.close(), workspaces[2].close()]);
  await Promise.all(everyone.map(page => connected(page, 3)));
  await button(host, "Maximize Call").click();
  await host.screenshot({ path: out + "four-person-meeting.png" });
  step = "sharing the meeting screen with three other people";
  await button(host, "Share screen").click();
  await Promise.all(guests.map(sharedScreen));
  await recordMeeting(host, guests, inbox);
  step = "transferring recording to a remaining participant when the recorder leaves";
  const starts = await host.evaluate(() => window.callProbe.encoderStarts);
  await button(host, "Record meeting").click();
  await recordingActive(host, guests, starts);
  await delay(3000);
  await button(host, "Leave Meeting").click();
  await Promise.all(guests.map(page => connected(page, 2)));
  const recordingTabs = () => Promise.all(guests.map(page => page.evaluate(() => window.callProbe.encoderStarts)));
  await expect.poll(async () => (await recordingTabs()).filter(Boolean).length, { timeout: 20_000 }).toBe(1);
  await delay(3000);
  assert.equal(inbox.messages.length, 4, "Only the earlier, stopped recording should have been delivered");
  step = "stopping from a different tab after the recorder leaves";
  const observer = (await recordingTabs()).findIndex(count => !count);
  await button(guests[observer], "Stop recording").click();
  await checkRecipients(inbox, 4, fourAttendees, ["Jamie Lee", "Morgan Davis", "Riley Chen"]);
  await Promise.all(guests.map(page => page.getByText("Recording", { exact: true }).waitFor({ state: "hidden" })));
  await guests[0].close();
  await connected(guests[1]);
  await button(guests[1], "Leave Meeting").click();
  await button(guests[2], "Leave Meeting").waitFor({ state: "detached" });
  assert.deepEqual(await conversations(host), original);
  assert.equal(inbox.messages.length, 12);
  console.log("Four-person video, audio, screen sharing and meeting continuation passed.");
}

async function verify() {
  const origin = process.env.CASTLE_TEST_URL;
  const code = process.env.CASTLE_SETUP_CODE;
  assert(origin && code && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
  const response = await fetch(origin + "/api/workspace", { redirect: "error" });
  assert(response.status === 401 && (await response.json()).error?.code === "SETUP_REQUIRED");
  const edge = process.platform === "win32" && existsSync("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe");
  const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? (edge ? "msedge" : "chromium"),
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--mute-audio"] });
  const errors: string[] = [];
  try {
    const open = async () => {
      const context = await browser.newContext({ viewport: { width: 1520, height: 900 }, serviceWorkers: "block" });
      context.setDefaultTimeout(18_000);
      context.on("page", page => page.on("pageerror", e => errors.push(e.message)));
      context.on("request", request => {
        if (request.url().endsWith("/api/messenger/recording") &&
          request.headers()["content-type"]?.startsWith("multipart/form-data")) recordingUploads++;
      });
      await context.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      await prepareCaller(page);
      return page;
    };
    async function post(page: Page, path: string, data: unknown) {
      const result = await page.request.post(origin + "/api/" + path, {
        headers: { origin: origin!, "X-Castle-Request": "workspace" }, data, maxRedirects: 0,
      });
      assert.equal(result.status(), 200, "Test " + path + " failed");
      return result.json();
    }
    step = "creating test sessions";
    const a = await open();
    const b = await open();
    const c = await open();
    const d = await open();
    const absent = await open();
    await post(a, "auth", { type: "setup", name: "Alex Reed", email: "alex@castle.example", password: pass(), code });
    for (const [name, account] of [["Jamie Lee", b], ["Morgan Davis", c], ["Riley Chen", d], ["Taylor Kim", absent]] as const) {
      const email = accountEmail(name);
      const invited = await post(a, "commands", { type: "inviteUser", input: { name, email, role: "Employee" } });
      const invitationId = invited.workspace.invitations.find((i: { email: string }) => i.email === email).id;
      const { token } = await post(a, "auth", { type: "invitationLink", invitationId });
      await post(account, "auth", { type: "join", token, email, password: pass() });
    }
    await absent.context().close();
    try {
      await b.setViewportSize({ width: 390, height: 844 });
      await b.addInitScript(() => localStorage.setItem("castle-dark", "true"));
      await Promise.all([a.goto(origin + "/#castle/dashboard"), b.goto(origin + "/#castle/dashboard")]);
      step = "opening Messages and starting a direct chat";
      await openMessages(a);
      await button(a, "Message Jamie Lee").first().waitFor();
      await a.screenshot({ path: out + "start.png" });
      await button(a, "New message").click();
      const dialog = a.getByRole("dialog", { name: "New Message" });
      await button(dialog, "Jamie Lee").click();
      await button(dialog, "Start Chat").click();
      await input(a).fill("The new listing photos are ready ");
      await button(a, "Insert emoji").click();
      await button(a, "🎉").click();
      await button(a, "Send message").click();
      await a.getByText("The new listing photos are ready 🎉", { exact: true }).last().waitFor();
      step = "checking unread counters, receipts, reply and reaction";
      await expect(button(b, "Quick messages")).toHaveAccessibleDescription("1 unread message", { timeout: 18_000 });
      await button(b, "Quick messages").click();
      await button(b, "Open chat with Alex Reed").click();
      const first = messages(b).first();
      await first.waitFor();
      await input(b).fill("Draft for Alex");
      await button(dock(b), "Minimize messages").click();
      await button(b, "Restore messages").click();
      await expect(input(b)).toHaveValue("Draft for Alex");
      step = "archiving and restoring a message in Quick messages";
      await messageAction(first, "Archive message");
      await first.waitFor({ state: "detached" });
      await button(b, "Chat details").click();
      await button(b, "Archived messages").click();
      await messageAction(first, "Restore message");
      await first.waitFor({ state: "detached" });
      await button(b, "Back To Chat").click();
      await expect(input(b)).toHaveValue("Draft for Alex");
      await first.waitFor();
      await input(b).fill("");
      await a.getByText("Seen", { exact: true }).waitFor();
      await first.hover();
      await button(first, "React").click();
      await button(b, "👍").click();
      await button(a, "👍 1").waitFor();
      await first.hover();
      await button(first, "Reply").click();
      await input(b).fill("Looking forward to seeing them!");
      await input(b).press("Enter");
      await messages(a).getByText("Looking forward to seeing them!", { exact: true }).waitFor();
      await button(dock(b), "Expand messages").click();
      await expect(button(dock(b), "Restore compact messages")).toBeVisible();
      await expect(b).toHaveURL(/#castle\/dashboard$/);
      step = "sending a photo and document";
      const png = await a.locator(".castle-logo").first().screenshot();
      await a.getByLabel("Choose photos").setInputFiles({ name: "castle.png", mimeType: "image/png", buffer: png });
      await a.getByLabel("Choose files").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Check orientation") });
      await button(a, "Send message").click();
      await button(b, "Preview castle.png").click();
      await b.getByRole("dialog", { name: "castle.png" }).waitFor();
      await b.keyboard.press("Escape");
      const download = b.getByRole("link", { name: "Download notes.txt" });
      const file = await b.request.get(new URL((await download.getAttribute("href"))!, origin).href);
      assert.equal(await file.text(), "Check orientation");
      await b.reload();
      await openMessages(b, "Alex Reed");
      await button(b, "Preview castle.png").waitFor();
      await a.screenshot({ path: out + "desktop.png" });
      await b.screenshot({ path: out + "mobile.png" });
      await expect(dock(b)).toBeInViewport({ ratio: .99 });
      assert(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      console.log("Direct messages, presence badges, replies, emoji, reactions, photo preview, file downloads and receipts passed.");
      step = "editing and searching";
      await input(a).fill("Pending approval");
      await input(a).press("Enter");
      const recent = article(a, "Pending approval");
      await recent.hover();
      await button(recent, "Edit message").click();
      await a.getByRole("textbox", { name: "Edit message" }).fill("Approved by the team");
      await button(a, "Save changes").click();
      await messages(b).getByText("Approved by the team").waitFor();
      await button(a, "Find messages").click();
      await a.getByLabel("Search this chat").fill("approved");
      await a.getByLabel("Search this chat").press("Enter");
      await expect(messages(a)).toHaveCount(1);
      await button(a, "Close search").click();
      const edited = article(a, "Approved by the team");
      await edited.hover();
      await button(edited, "Delete Message").click();
      await button(a.getByRole("dialog"), "Delete For Everyone").click();
      await b.getByText("Message Deleted", { exact: true }).last().waitFor();
      await button(b, "Back to messages").click();
      await button(b, "Open chat with Alex Reed").click();
      console.log("Edit, search and delete passed.");
      await personalMessages(a, b);

      const caller = a, recipient = b;
      step = "rejecting a blocked call tab without starting a call";
      const windowOpen = await caller.evaluateHandle(() => window.open);
      await caller.evaluate(() => { window.open = () => null; });
      await button(caller, "Voice call").click();
      await call(caller).getByText(/Allow pop-ups/).waitFor();
      await button(caller, "Dismiss call message").click();
      await caller.evaluate(original => { window.open = original; }, windowOpen);
      step = "rejecting a different account before the call tab requests devices";
      await caller.context().route("**/api/messenger", route => {
        if (route.request().frame().page() === caller) return route.fallback();
        return route.fulfill({ json: { viewerId: "different-account" } });
      });
      const stale = await launch(caller, button(caller, "Video call"));
      await stale.getByText(/Your account changed/).waitFor();
      assert.equal(await stale.evaluate(() => window.callProbe.deviceRequests), 0);
      await caller.context().unroute("**/api/messenger");
      await stale.close();
      for (const type of ["Voice", "Video"]) {
        step = type + " call";
        const a = await launch(caller, button(caller, type + " call"));
        const probe = await a.evaluateHandle(() => window.callProbe);
        await a.waitForFunction(({ tones }) => [...tones].some(ctx => ctx.state === "running"), probe);
        const b = await launch(recipient, button(recipient, "Answer call"));
        const receiver = await b.evaluateHandle(() => window.callProbe);
        await a.waitForFunction(({ tones }) => [...tones].every(ctx => ctx.state === "closed"), probe);
        for (const page of [a, b]) {
          await connected(page);
          await checkDevices(page, type === "Video" ? ["live"] : []);
          if (type === "Video") await remoteCameras(page, 1);
        }
        if (type === "Voice") {
          step = "reloading the caller's workspace during the voice call";
          await caller.reload();
          await openMessages(caller, "Jamie Lee");
          await expect(button(caller, "Voice call")).toBeDisabled();
          await Promise.all([connected(a), connected(b)]);
        }
        await button(a, "Mute Microphone").click();
        await button(a, "Unmute Microphone").click();
        if (type === "Video") {
          await a.screenshot({ path: out + "call.png" });
          step = "releasing the camera and keeping the microphone live after a denied restart";
          await button(b, "Turn Camera Off").click();
          await checkDevices(b, ["ended"]);
          await a.getByText("Camera Off", { exact: true }).waitFor();
          await b.evaluate(() => { window.callProbe.denyNextCamera = true; });
          await button(b, "Turn Camera On").click();
          await call(b).getByText(/Camera access was denied/).waitFor();
          await checkDevices(b, ["ended"], 2);
          await connected(a);
          await button(b, "Turn Camera On").click();
          await remoteCameras(a, 1);
          await checkDevices(b, ["ended", "live"], 3);
        }
        step = type + " call screen sharing";
        await button(a, "Share screen").click();
        await sharedScreen(b);
        if (type === "Voice") await button(a, "Stop sharing").click();
        else await probe.evaluate(({ display }) => {
          // Simulate the browser's own Stop sharing action.
          display!.stop();
          display!.dispatchEvent(new Event("ended"));
        });
        await b.locator('video[aria-label="Shared screen"]').waitFor({ state: "detached" });
        assert.equal(await probe.evaluate(({ display }) => display?.readyState), "ended");
        if (type === "Video") await expect(b.locator('video[aria-label="Remote camera"]')).toBeVisible();
        if (type === "Voice") {
          step = "sharing from the answering side and stopping while hidden";
          await button(b, "Share screen").click();
          await sharedScreen(a);
          await button(b, "Hide Call").click();
          await waitForAudio(b, 1);
          await button(b, "Stop Sharing").click();
          assert.equal(await receiver.evaluate(({ display }) => display?.readyState), "ended");
          await button(b, "Show Call").click();
          await a.locator('video[aria-label="Shared screen"]').waitFor({ state: "detached" });
          await Promise.all([a, b].map(page => checkDevices(page, [])));
        }
        step = type + " call window controls";
        await button(a, "Maximize Call").click();
        await expect(call(a)).toHaveCSS("width", "1520px");
        await expect(call(a)).toHaveCSS("height", "900px");
        await button(a, "Restore Call").click();
        await button(a, "Hide Call").click();
        await expect(button(a, "End Call")).toBeHidden();
        await waitForAudio(a, 1);
        await button(a, "Show Call").click();
        await button(a, "Minimize Call").click();
        await button(a, "Expand Call").click();
        await button(a, "End Call").click();
        await button(b, "End Call").waitFor({ state: "detached" });
        await a.reload();
        await a.getByText("Start or answer a call from Castle Messages.").waitFor();
        assert.equal(await a.evaluate(() => window.callProbe.deviceRequests), 0);
        await expect(call(a)).toHaveCount(0);
        await Promise.all([a.close(), b.close()]);
        console.log(type + " call connected with simulated devices and ended on both clients.");
      }
      step = "creating a named group";
      await button(a, "New message").click();
      await button(a.getByRole("dialog"), "Jamie Lee").click();
      await button(a.getByRole("dialog"), "Morgan Davis").click();
      await a.getByLabel("Group Name").fill("Listing team");
      await button(a, "Create Group").click();
      await a.getByRole("region", { name: "Conversation with Listing team" }).waitFor();
      await expect(button(a, "Voice meeting")).toBeEnabled();
      await input(a).fill("Welcome to the team.");
      await input(a).press("Enter");
      await button(b, "Back to messages").click();
      await button(b, "Open chat with Listing team").click();
      await messages(b).getByText("Welcome to the team.").waitFor();
      await button(a, "Chat details").click();
      await button(a, "Pin Chat").click();
      await button(a, "Unpin Chat").waitFor();
      await button(a, "Mute Messages").click();
      await button(a, "Unmute Messages").waitFor();
      await button(a, "Close details").click();
      step = "starting a group meeting";
      await c.goto(origin + "/#castle/dashboard");
      await openMessages(c, "Listing team");
      const thread = c.getByRole("region", { name: "Conversation with Listing team" });
      await thread.waitFor();
      const third = c;
      const rosterInbox = await startRecordingInbox();
      try {
        const a = await launch(caller, button(caller, "Video meeting"));
        const probe = await a.evaluateHandle(() => window.callProbe);
        await button(call(third), "Decline meeting").click();
        await a.waitForFunction(({ tones }) => [...tones].some(ctx => ctx.state === "running"), probe);
        const b = await launch(recipient, button(call(recipient), "Join meeting"));
        await connected(a);
        assert(await probe.evaluate(({ tones }) => [...tones].every(ctx => ctx.state === "closed")));
        await button(a, "Share screen").click();
        await sharedScreen(b);
        step = "recording only after Jamie clicks Record with Alex present";
        await connected(b);
        assert.equal(recordingUploads, 0);
        const first = await startRecording(b, [a], rosterInbox);
        await delay(3000);
        step = "joining while the presenter shares a screen with the camera released";
        await button(a, "Turn Camera Off").click();
        await checkDevices(a, ["ended"]);
        await remoteCameras(b, 0);
        const c = await launch(third, button(thread, "Join meeting"));
        await Promise.all([a, b, c].map(page => connected(page, 2)));
        await Promise.all([remoteCameras(a, 2), remoteCameras(b, 1), remoteCameras(c, 1), sharedScreen(b), sharedScreen(c)]);
        await checkDevices(a, ["ended"]);
        step = "continuing the recording when Morgan joins without emailing the first part";
        const second = await recordingActive(b, [a, c], first);
        await delay(3000);
        assert.equal(rosterInbox.messages.length, 0);
        step = "restoring video for existing and late participants without interrupting the share";
        await button(a, "Turn Camera On").click();
        await Promise.all([remoteCameras(b, 2), remoteCameras(c, 2), sharedScreen(b), sharedScreen(c)]);
        await checkDevices(a, ["ended", "live"]);
        await Promise.all([a, b, c].map(page => connected(page, 2)));
        await c.screenshot({ path: out + "meeting.png" });
        await b.screenshot({ path: out + "meeting-mobile.png" });
        await button(b, "Maximize Call").click();
        await expect(call(b)).toHaveCSS("width", "390px");
        await expect(button(b, "Leave Meeting")).toBeInViewport({ ratio: .99 });
        await b.keyboard.press("Escape");
        await button(b, "Maximize Call").waitFor();
        step = "continuing the meeting after the starter leaves";
        await button(a, "Leave Meeting").click();
        await Promise.all([connected(b), connected(c)]);
        assert.equal(await probe.evaluate(({ display }) => display?.readyState), "ended");
        step = "continuing with Jamie and Morgan without emailing earlier parts";
        await recordingActive(b, [c], second);
        await delay(3000);
        assert.equal(rosterInbox.messages.length, 0);
        step = "delivering all three parts and the complete summary to both early and late attendees";
        await button(b, "Stop recording").click();
        await b.getByText(/Recording emailed/i).first().waitFor({ timeout: 30_000 });
        await checkRecipients(rosterInbox, 0, ["Alex Reed", "Jamie Lee"],
          ["Alex Reed", "Jamie Lee", "Morgan Davis"], ["Jamie Lee", "Morgan Davis"]);
        assert.equal(recordingUploads, 3);
        await button(b, "Leave Meeting").click();
        await button(c, "Leave Meeting").waitFor({ state: "detached" });
        assert.equal(rosterInbox.messages.length, 9);
        console.log("All three attendees received the complete recording after a late join and an early departure.");
        await Promise.all([a.close(), b.close(), c.close()]);
      } finally { await rosterInbox.close(); }
      step = "keeping a voice meeting live when one screen sender fails";
      {
        const a = await launch(caller, button(caller, "Voice meeting"));
        const [b, c] = await Promise.all([recipient, third].map(page => launch(page, button(call(page), "Join meeting"))));
        await Promise.all([a, b, c].map(page => connected(page, 2)));
        await expect(call(a).locator("video")).toHaveCount(0);
        await a.evaluate(() => {
          const original = RTCRtpSender.prototype.replaceTrack;
          RTCRtpSender.prototype.replaceTrack = function(track) {
            if (track?.kind !== "video") return original.call(this, track);
            RTCRtpSender.prototype.replaceTrack = original;
            return Promise.reject(new DOMException("Test sender failure", "InvalidModificationError"));
          };
        });
        await button(a, "Share screen").click();
        await call(a).getByText("Some participants can’t see your screen.").waitFor();
        await Promise.any([sharedScreen(b), sharedScreen(c)]);
        await waitForAudio(a, 2);
        await button(a, "Stop sharing").click();
        await Promise.all([a, b, c].map(page => checkDevices(page, [])));
        await button(a, "Leave Meeting").click();
        await button(b, "Leave Meeting").click();
        await button(c, "Leave Meeting").waitFor({ state: "detached" });
        console.log("Voice meeting and isolated screen sender failure passed.");
        await Promise.all([a.close(), b.close(), c.close()]);
      }
      step = "loading older messages and checking the compact layout";
      const sync: ChatSync = await post(a, "messenger", { type: "sync" });
      const conversationId = sync.conversations.find(chat => chat.name === "Listing team")?.id;
      assert(conversationId, "The Listing team conversation should exist");
      for (let i = 0; i < 41; i++) {
        await post(a, "messenger", { type: "send", nonce: crypto.randomUUID(), conversationId, body: "Handover item " + i });
      }
      await messages(a).getByText("Handover item 40").waitFor();
      await button(a, "Load Earlier Messages").click();
      await messages(a).getByText("Welcome to the team.").waitFor();
      await b.setViewportSize({ width: 320, height: 568 });
      await input(b).fill("Checking handover");
      await button(b, "Insert emoji").click();
      await expect(b.getByRole("dialog", { name: "Emoji picker" })).toBeInViewport({ ratio: .99 });
      await b.keyboard.press("Escape");
      assert(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await personalChat(a, c);
      await b.setViewportSize({ width: 390, height: 844 });
      await d.goto(origin + "/#castle/dashboard");
      const inbox = await startRecordingInbox();
      try {
        await fourPersonMeeting(a, [b, c, d], page => post(page, "messenger", { type: "sync" }), inbox);
      } finally { await inbox.close(); }
      assert.deepEqual(errors, []);
      console.log("Group chat, pinning and responsive layouts passed.");
    } catch (error) {
      for (const [index, page] of browser.contexts().flatMap(context => context.pages()).entries()) {
        await page.screenshot({ path: out + "error-" + index + ".png" }).catch(() => {});
      }
      throw error;
    }
  } finally { await browser.close(); }
}

verify().catch(error => {
  console.error("Messenger test failed while " + step, error instanceof Error ? error.message.slice(0, 600) : "");
  process.exitCode = 1;
});
