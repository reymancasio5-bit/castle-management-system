// Use the isolated, randomly named schema created by scripts/test-postgres.mjs.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chromium, expect, type Page, type Locator } from "@playwright/test";

const button = (root: Page | Locator, name: string) => root.getByRole("button", { name, exact: true });
const input = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const pass = () => randomBytes(24).toString("hex");
const out = "test-results/messenger/";
let step = "checking the disposable database";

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
    await post(a, "auth", { type: "setup", name: "Alex Reed", email: "alex@castle.example", password: pass(), code });
    for (const [name, account] of [["Jamie Lee", b], ["Morgan Davis", await open()]] as const) {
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
      await button(a.getByRole("dialog"), "Delete").click();
      await b.getByText("Message deleted", { exact: true }).last().waitFor();
      await button(b, "Back to messages").click();
      await button(b, "Open chat with Alex Reed").click();
      console.log("Edit, search and delete passed.");

      for (const type of ["Voice", "Video"]) {
        step = type + " call";
        await button(a, type + " call").click();
        await button(b, "Answer call").click();
        for (const page of [a, b]) {
          const call = page.getByRole("region", { name: "Castle call" });
          await call.getByText("Connected", { exact: true }).waitFor({ timeout: 28_000 });
          await page.waitForFunction(() => {
            const audio = document.querySelector("audio")?.srcObject as MediaStream | null;
            return audio?.getAudioTracks().some(track => track.readyState === "live" && !track.muted);
          });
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
      assert.equal(await button(a, "Video call").count(), 0);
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
      assert.deepEqual(errors, []);
      console.log("Group chat, pinning and responsive layouts passed.");
    } catch (error) {
      for (const [index, page] of [a, b].entries()) await page.screenshot({ path: out + "error-" + index + ".png" }).catch(() => {});
      throw error;
    }
  } finally { await browser.close(); }
}

verify().catch(error => {
  console.error("Messenger test failed while " + step, error instanceof Error ? error.message.slice(0, 600) : "");
  process.exitCode = 1;
});
