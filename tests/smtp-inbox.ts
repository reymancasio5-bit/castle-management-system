import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";

// A local sink for the password tests. Never forward any message or log its contents.
export async function startTestInbox() {
  const port = Number(process.env.CASTLE_SMTP_PORT);
  assert(process.env.CASTLE_SMTP_HOST === "127.0.0.1" && Number.isInteger(port) && port > 0 && port <= 65535);
  const messages: { to: string; password: string }[] = [];
  const server = createServer(socket => {
    socket.setTimeout(10_000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    let to = "", password = "", data = false;
    const reply = (line: string) => socket.write(line + "\r\n");
    reply("220 localhost test inbox");
    const input = createInterface({ input: socket, crlfDelay: Infinity });
    input.on("error", () => socket.destroy());
    input.on("line", line => {
      if (data) {
        if (line !== ".") {
          const match = /^Temporary password: (\S+)$/.exec(line);
          if (match) password = match[1];
          return;
        }
        if (password) messages.push({ to, password });
        reply(password ? "250 accepted" : "550 missing temporary password");
        to = password = "";
        data = false;
      } else if (/^(EHLO|HELO|MAIL FROM:)/i.test(line)) {
        reply("250 localhost");
      } else if (/^RCPT TO:/i.test(line)) {
        to = /^RCPT TO:\s*<([^<>\s@]+@castle\.example)>$/i.exec(line)?.[1] ?? "";
        reply(to ? "250 ok" : "550 test addresses only");
      } else if (line === "DATA" && to) {
        data = true;
        reply("354 send mail");
      } else if (line === "QUIT") {
        socket.end("221 bye\r\n");
      } else {
        reply("500 unexpected command");
      }
    });
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return {
    messages,
    close: () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}
