// Use the isolated, randomly named schema created by scripts/test-postgres.mjs.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chromium, expect, type Page, type Locator } from "@playwright/test";

const button = (root: Page | Locator, name: string) => root.getByRole("button", { name, exact: true });
const input = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const article = (page: Page, text: string) => page.getByRole("article").filter({ hasText: text });
const directory = (page: Page) => page.getByRole("region", { name: "Conversations", exact: true });
const call = (page: Page) => page.getByRole("region", { name: "Castle call" });
const pass = () => randomBytes(24).toString("hex");
const out = "test-results/messenger/";
let step = "checking the disposable database";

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
  await button(a, "Back to chat").click();
  await article(a, received).waitFor();
  await expect(article(a, sent)).toHaveCount(0);
  await button(directory(a), "Archived").click();
  await button(directory(a), "View archived messages in Jamie Lee").click();
  await article(a, sent).hover();
  await a.screenshot({ path: out + "archive.png" });
  await messageAction(article(a, sent), "Restore message");
  await article(a, sent).waitFor({ state: "detached" });
  await button(a, "Back to chat").click();
  await button(directory(a), "All").click();
  step = "deleting sent and received messages only for me";
  for (const text of [sent, received]) {
    await messageAction(article(a, text), "Delete message");
    const dialog = a.getByRole("dialog");
    await button(dialog, "Delete for me").waitFor();
    await expect(button(dialog, "Delete for everyone")).toHaveCount(text === sent ? 1 : 0);
    await button(dialog, "Delete for me").click();
    await dialog.waitFor({ state: "detached" });
    await article(a, text).waitFor({ state: "detached" });
  }
  await Promise.all([a.reload(), b.reload()]);
  await button(a, "Preview castle.png").waitFor();
  for (const text of [sent, received]) {
    await expect(article(a, text)).toHaveCount(0);
    await article(b, text).waitFor();
  }
  step = "canceling deletion on a narrow screen";
  await messageAction(article(b, sent), "Delete message");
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
  await button(a.getByRole("dialog"), "Delete for me").click();
  await a.getByRole("dialog").waitFor({ state: "detached" });
  await group.waitFor({ state: "detached" });
  await Promise.all([a.reload(), c.reload()]);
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
  await expect(a.getByRole("article")).toHaveCount(1);
  await expect(button(a, "Load earlier messages")).toHaveCount(0);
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

// Only replace the OS display picker. The video must travel through WebRTC to each receiver.
async function prepareCaller(page: Page) {
  return page.evaluateHandle(() => {
    const probe = { tones: new Set<BaseAudioContext>(), display: null as MediaStreamTrack | null };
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
    return probe;
  });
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
      const page = await browser.newPage({ viewport: { width: 1520, height: 900 }, serviceWorkers: "block" });
      page.setDefaultTimeout(18_000);
      page.on("pageerror", e => errors.push(e.message));
      await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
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
    await post(a, "auth", { type: "setup", name: "Alex Reed", email: "alex@castle.example", password: pass(), code });
    for (const [name, account] of [["Jamie Lee", b], ["Morgan Davis", c]] as const) {
      const email = name.split(" ")[0].toLowerCase() + "@castle.example";
      const invited = await post(a, "commands", { type: "inviteUser", input: { name, email, role: "Employee" } });
      const invitationId = invited.workspace.invitations.find((i: { email: string }) => i.email === email).id;
      const { token } = await post(a, "auth", { type: "invitationLink", invitationId });
      await post(account, "auth", { type: "join", token, email, password: pass() });
    }
    try {
      await b.setViewportSize({ width: 390, height: 844 });
      await b.addInitScript(() => localStorage.setItem("castle-dark", "true"));
      await Promise.all([a.goto(origin + "/#castle/dashboard"), b.goto(origin + "/#castle/dashboard")]);
      step = "opening Messages and starting a direct chat";
      await button(a, "Messages").click();
      await button(a, "Message Jamie Lee").first().waitFor();
      await a.screenshot({ path: out + "start.png" });
      await button(a, "New message").click();
      const dialog = a.getByRole("dialog", { name: "New message" });
      await button(dialog, "Jamie Lee").click();
      await button(dialog, "Start chat").click();
      await input(a).fill("The new listing photos are ready ");
      await button(a, "Insert emoji").click();
      await button(a, "🎉").click();
      await button(a, "Send message").click();
      await a.getByText("The new listing photos are ready 🎉", { exact: true }).last().waitFor();
      step = "checking unread counters, receipts, reply and reaction";
      await b.getByRole("button", { name: "Quick messages" }).locator("i").waitFor();
      await button(b, "Quick messages").click();
      await button(b, "Open chat with Alex Reed").click();
      const first = b.getByRole("article").first();
      await first.waitFor();
      await input(b).fill("Draft for Alex");
      await button(b, "Minimize chat").click();
      await button(b, "Restore messages").click();
      await expect(input(b)).toHaveValue("Draft for Alex");
      step = "archiving and restoring a message in Quick messages";
      await messageAction(first, "Archive message");
      await first.waitFor({ state: "detached" });
      await button(b, "Chat details").click();
      await button(b, "Archived messages").click();
      await messageAction(first, "Restore message");
      await first.waitFor({ state: "detached" });
      await button(b, "Back to chat").click();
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
      await a.getByRole("article").getByText("Looking forward to seeing them!", { exact: true }).waitFor();
      await button(b, "Open in Messages").click();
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
      await button(b, "Preview castle.png").waitFor();
      await a.screenshot({ path: out + "desktop.png" });
      await b.screenshot({ path: out + "mobile.png" });
      assert(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight + 1));
      console.log("Direct messages, presence badges, replies, emoji, reactions, photo preview, file downloads and receipts passed.");
      step = "editing and searching";
      await input(a).fill("Pending approval");
      await input(a).press("Enter");
      const recent = a.getByRole("article").filter({ hasText: "Pending approval" });
      await recent.hover();
      await button(recent, "Edit message").click();
      await a.getByRole("textbox", { name: "Edit message" }).fill("Approved by the team");
      await button(a, "Save changes").click();
      await b.getByRole("article").getByText("Approved by the team").waitFor();
      await button(a, "Find messages").click();
      await a.getByLabel("Search this chat").fill("approved");
      await a.getByLabel("Search this chat").press("Enter");
      await expect(a.getByRole("article")).toHaveCount(1);
      await button(a, "Close search").click();
      const edited = a.getByRole("article").filter({ hasText: "Approved by the team" });
      await edited.hover();
      await button(edited, "Delete message").click();
      await button(a.getByRole("dialog"), "Delete for everyone").click();
      await b.getByText("Message deleted", { exact: true }).last().waitFor();
      await button(b, "Back to messages").click();
      await button(b, "Open chat with Alex Reed").click();
      console.log("Edit, search and delete passed.");
      await personalMessages(a, b);

      const probe = await prepareCaller(a);
      const receiver = await prepareCaller(b);
      for (const type of ["Voice", "Video"]) {
        step = type + " call";
        await button(a, type + " call").click();
        await a.waitForFunction(({ tones }) => [...tones].some(ctx => ctx.state === "running"), probe);
        await button(b, "Answer call").click();
        await a.waitForFunction(({ tones }) => [...tones].every(ctx => ctx.state === "closed"), probe);
        for (const page of [a, b]) {
          await connected(page);
          if (type === "Video") await page.waitForFunction(() => {
            const video = document.querySelector<HTMLVideoElement>('video[aria-label="Remote camera"]');
            return video && video.videoWidth > 0;
          });
        }
        await button(a, "Mute microphone").click();
        await button(a, "Unmute microphone").click();
        if (type === "Video") {
          await a.screenshot({ path: out + "call.png" });
          await button(b, "Turn camera off").click();
          await a.getByText("Camera off", { exact: true }).waitFor();
          await button(b, "Turn camera on").click();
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
          await button(b, "Hide call").click();
          await waitForAudio(b, 1);
          await button(b, "Stop sharing").click();
          assert.equal(await receiver.evaluate(({ display }) => display?.readyState), "ended");
          await button(b, "Show call").click();
          await a.locator('video[aria-label="Shared screen"]').waitFor({ state: "detached" });
        }
        step = type + " call window controls";
        await button(a, "Maximize call").click();
        await expect(call(a)).toHaveCSS("width", "1520px");
        await expect(call(a)).toHaveCSS("height", "900px");
        await button(a, "Restore call").click();
        await button(a, "Hide call").click();
        await expect(button(a, "End call")).toBeHidden();
        await waitForAudio(a, 1);
        await button(a, "Show call").click();
        await button(a, "Minimize call").click();
        await button(a, "Expand call").click();
        await button(a, "End call").click();
        await button(b, "End call").waitFor({ state: "detached" });
        console.log(type + " call connected with simulated devices and ended on both clients.");
      }
      step = "creating a named group";
      await button(a, "New message").click();
      await button(a.getByRole("dialog"), "Jamie Lee").click();
      await button(a.getByRole("dialog"), "Morgan Davis").click();
      await a.getByLabel("Group name").fill("Listing team");
      await button(a, "Create group").click();
      await a.getByRole("region", { name: "Conversation with Listing team" }).waitFor();
      await expect(button(a, "Voice meeting")).toBeEnabled();
      await input(a).fill("Welcome to the team.");
      await input(a).press("Enter");
      await button(b, "Back to messages").click();
      await button(b, "Open chat with Listing team").click();
      await b.getByRole("article").getByText("Welcome to the team.").waitFor();
      await button(a, "Chat details").click();
      await button(a, "Pin chat").click();
      await button(a, "Unpin chat").waitFor();
      await button(a, "Mute messages").click();
      await button(a, "Unmute messages").waitFor();
      await button(a, "Close details").click();
      step = "starting a group meeting";
      await c.goto(a.url());
      const thread = c.getByRole("region", { name: "Conversation with Listing team" });
      await thread.waitFor();
      await button(a, "Video meeting").click();
      await button(call(c), "Decline meeting").click();
      await a.waitForFunction(({ tones }) => [...tones].some(ctx => ctx.state === "running"), probe);
      await button(call(b), "Join meeting").click();
      await connected(a);
      assert(await probe.evaluate(({ tones }) => [...tones].every(ctx => ctx.state === "closed")));
      await button(a, "Share screen").click();
      await sharedScreen(b);
      step = "joining an ongoing meeting with a screen share";
      await button(thread, "Join meeting").click();
      await Promise.all([a, b, c].map(page => connected(page, 2)));
      await sharedScreen(c);
      await c.screenshot({ path: out + "meeting.png" });
      await b.screenshot({ path: out + "meeting-mobile.png" });
      await button(b, "Maximize call").click();
      await expect(call(b)).toHaveCSS("width", "390px");
      await expect(button(b, "Leave meeting")).toBeInViewport({ ratio: .99 });
      await b.keyboard.press("Escape");
      await button(b, "Maximize call").waitFor();
      step = "continuing the meeting after the starter leaves";
      await button(a, "Leave meeting").click();
      await Promise.all([connected(b), connected(c)]);
      assert.equal(await probe.evaluate(({ display }) => display?.readyState), "ended");
      await button(b, "Leave meeting").click();
      await button(c, "Leave meeting").waitFor({ state: "detached" });
      console.log("Three-way meeting, late join, display sharing and participant departure passed.");
      step = "keeping a voice meeting live when one screen sender fails";
      await button(a, "Voice meeting").click();
      await Promise.all([b, c].map(page => button(call(page), "Join meeting").click()));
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
      await button(a, "Leave meeting").click();
      await button(b, "Leave meeting").click();
      await button(c, "Leave meeting").waitFor({ state: "detached" });
      console.log("Voice meeting and isolated screen sender failure passed.");
      step = "loading older messages and checking the compact layout";
      const conversationId = a.url().split("/").at(-1);
      for (let i = 0; i < 41; i++) {
        await post(a, "messenger", { type: "send", nonce: crypto.randomUUID(), conversationId, body: "Handover item " + i });
      }
      await a.getByRole("article").getByText("Handover item 40").waitFor();
      await button(a, "Load earlier messages").click();
      await a.getByRole("article").getByText("Welcome to the team.").waitFor();
      await b.setViewportSize({ width: 320, height: 568 });
      await input(b).fill("Checking handover");
      await button(b, "Insert emoji").click();
      await expect(b.getByRole("dialog", { name: "Emoji picker" })).toBeInViewport({ ratio: .99 });
      await b.keyboard.press("Escape");
      assert(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await personalChat(a, c);
      assert.deepEqual(errors, []);
      console.log("Group chat, pinning and responsive layouts passed.");
    } catch (error) {
      for (const [index, page] of [a, b, c].entries()) await page.screenshot({ path: out + "error-" + index + ".png" }).catch(() => {});
      throw error;
    }
  } finally { await browser.close(); }
}

verify().catch(error => {
  console.error("Messenger test failed while " + step, error instanceof Error ? error.message.slice(0, 600) : "");
  process.exitCode = 1;
});
