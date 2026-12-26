import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";

type Message = { to: string; raw: string };

// Disposable receiver for the Messenger tests. Never relay mail or log MIME bodies.
export async function startRecordingInbox(rejectOnce?: { to: string; part: number }) {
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
        const raw = data.join("\r\n");
        const reject = rejectOnce?.to === to && raw.includes("| Part " + String(rejectOnce.part).padStart(3, "0"));
        if (reject) rejectOnce = undefined;
        else messages.push({ to, raw });
        data = undefined;
        to = "";
        reply(reject ? "450 temporary failure" : "250 accepted");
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

function inlineText(part: string) {
  const separator = part.indexOf("\r\n\r\n");
  assert(separator > 0, "Expected a message body");
  const headers = part.slice(0, separator);
  assert(/Content-Type: text\/plain/i.test(headers) && !/Content-Disposition: attachment/i.test(headers));
  const body = part.slice(separator + 4);
  if (/Content-Transfer-Encoding: base64/i.test(headers)) return Buffer.from(body, "base64").toString("utf8");
  if (/Content-Transfer-Encoding: quoted-printable/i.test(headers)) {
    const bytes = body.replace(/=\r\n/g, "").replace(/=([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    return Buffer.from(bytes, "latin1").toString("utf8");
  }
  return body;
}

export function decodeRecordingMail(raw: string) {
  const headers = raw.split("\r\n\r\n", 1)[0].replace(/\r\n[ \t]+/g, " ");
  const subject = /^Subject: Castle meeting recording .* UTC \| Part (\d{3})$/im.exec(headers);
  assert(subject, "Expected the recording part number in the subject");
  const boundary = /boundary="([^"]+)"/i.exec(headers)?.[1];
  assert(boundary, "Expected a multipart email");
  const [body, ...files] = raw.split("--" + boundary).slice(1, -1);
  assert.equal(files.length, 2);
  assert(files.every(part => /Content-Disposition: attachment/i.test(part)));
  const attachment = (type: RegExp) => {
    const file = files.find(part => type.test(part));
    assert(file && /Content-Transfer-Encoding: base64/i.test(file), "Expected an encoded attachment");
    return Buffer.from(file.split("\r\n\r\n")[1], "base64");
  };
  return {
    headers, part: Number(subject[1]), text: inlineText(body),
    video: attachment(/Content-Type: video\/(webm|mp4)/i),
    transcript: attachment(/Content-Type: text\/plain; charset=utf-8/i).toString("utf8"),
  };
}

export function assertRecordingMail(messages: Message[], expectedEmails: string[], rosters: string[][]) {
  const parts = rosters.length;
  const recipients = Array.from({ length: parts }, (): string[] => []);
  const videos = new Map<number, Buffer>();
  for (const { to, raw } of messages) {
    const { headers, part, text, video, transcript } = decodeRecordingMail(raw);
    assert(part >= 1 && part <= parts, "Unexpected recording part");
    recipients[part - 1].push(to);
    assert.deepEqual(headers.match(/^To: .+$/gim), ["To: " + to]);
    assert(!/^(Cc|Bcc):/im.test(headers));
    assert(text.includes("The team agreed to a Friday inspection. René will confirm the time for unit " + parts + "."),
      "Expected the entire recording's AI summary in each email body");
    assert(!text.includes("Castle test meeting transcript."), "The transcript should remain a separate attachment");
    // Fake microphones can be quiet. Validate the actual turns rather than requiring every participant to speak.
    const sections = transcript.split("\n\n");
    assert.equal(sections.length, parts, "Each recipient must receive the full meeting transcript");
    for (const [index, section] of sections.entries()) {
      const lines = section.split("\n");
      if (parts > 1) assert.equal(lines.shift(), `Part ${index + 1} of ${parts}`);
      assert(lines.length);
      let last = "";
      for (const line of lines) {
        const turn = /^\[(\d{2}:[0-5]\d)\] ([^:]+): Castle test meeting transcript\.$/.exec(line);
        assert(turn && rosters[index].includes(turn[2]), "Expected a real speaker present in this part");
        assert(turn[1] >= last, "Speaker turns must be chronological");
        last = turn[1];
      }
    }
    assert(video.length > 512, "Missing video frames");
    const firstVideo = videos.get(part);
    if (firstVideo) {
      assert(firstVideo.equals(video), "Every participant should receive the same video");
      continue;
    }
    for (const previous of videos.values()) assert(!previous.equals(video), "A recording part was repeated");
    videos.set(part, video);
    if (video.subarray(4, 8).toString("ascii") === "ftyp") {
      assert(video.includes("vide") && video.includes("soun"), "MP4 must contain video and audio");
    } else {
      assert.equal(video.readUInt32BE(0), 0x1a45dfa3, "Expected a WebM container");
      assert(video.includes("V_") && video.includes("A_OPUS"), "WebM must contain video and audio");
    }
  }
  for (const emails of recipients) assert.deepEqual(emails.sort(), [...expectedEmails].sort());
  const firstVideo = videos.get(1);
  assert(firstVideo, "No participants received a recording");
  return firstVideo;
}
