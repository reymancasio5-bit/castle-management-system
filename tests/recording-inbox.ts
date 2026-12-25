import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";

type Message = { to: string; raw: string };

// Disposable receiver for the Messenger browser suite. Never relay mail or log MIME bodies.
export async function startRecordingInbox() {
  const port = Number(process.env.CASTLE_SMTP_PORT);
  assert(process.env.CASTLE_SMTP_HOST === "127.0.0.1" && Number.isInteger(port) && port > 0 && port <= 65535);
  const messages: Message[] = [];
  const server = createServer(socket => {
    socket.setTimeout(15_000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    let to = "";
    let data: string[] | undefined;
    const reply = (line: string) => socket.write(line + "\r\n");
    reply("220 localhost recording inbox");
    const input = createInterface({ input: socket, crlfDelay: Infinity });
    input.on("error", () => socket.destroy());
    input.on("line", line => {
      if (data) {
        if (line !== ".") {
          data.push(line.replace(/^\.\./, "."));
          return;
        }
        messages.push({ to, raw: data.join("\r\n") });
        data = undefined;
        to = "";
        reply("250 accepted");
      } else if (/^(EHLO|HELO|MAIL FROM:)/i.test(line)) {
        reply("250 localhost");
      } else if (/^RCPT TO:/i.test(line)) {
        const recipient = /^RCPT TO:\s*<([^<>\s@]+@castle\.example)>$/i.exec(line)?.[1];
        if (to || !recipient) return reply("550 one test recipient required");
        to = recipient;
        reply("250 ok");
      } else if (line === "DATA" && to) {
        data = [];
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

export function assertRecordingMail(messages: Message[], expectedEmails: string[]) {
  assert.deepEqual(messages.map(message => message.to).sort(), [...expectedEmails].sort());
  let firstVideo: Buffer | undefined;
  for (const { to, raw } of messages) {
    const headers = raw.split("\r\n\r\n", 1)[0].replace(/\r\n[ \t]+/g, " ");
    assert.deepEqual(headers.match(/^To: .+$/gim), ["To: " + to]);
    assert(!/^(Cc|Bcc):/im.test(headers));
    assert(/^Subject: Castle meeting recording .* UTC \| Part 001$/im.test(headers));
    const boundary = /boundary="([^"]+)"/i.exec(headers)?.[1];
    assert(boundary, "Expected a multipart email");
    const files = raw.split("--" + boundary).filter(part => /Content-Disposition: attachment/i.test(part));
    assert.equal(files.length, 2);
    const attachment = (type: RegExp) => {
      const file = files.find(part => type.test(part));
      assert(file && /Content-Transfer-Encoding: base64/i.test(file), "Expected an encoded attachment");
      return Buffer.from(file.split("\r\n\r\n")[1], "base64");
    };
    const video = attachment(/Content-Type: video\/(webm|mp4)/i);
    assert(video.length > 512, "Missing video frames");
    if (firstVideo) assert(firstVideo.equals(video), "Every participant should receive the same video");
    else firstVideo = video;
    if (video.subarray(4, 8).toString("ascii") === "ftyp") {
      assert(video.includes("vide") && video.includes("soun"), "MP4 must contain video and audio");
    } else {
      assert.equal(video.readUInt32BE(0), 0x1a45dfa3, "Expected a WebM container");
      assert(video.includes("V_") && video.includes("A_OPUS"), "WebM must contain video and audio");
    }
    const transcript = attachment(/Content-Type: text\/plain; charset=utf-8/i);
    assert.equal(transcript.toString("utf8"), "Castle test meeting transcript.");
  }
  assert(firstVideo, "No participants received a recording");
  return firstVideo;
}
