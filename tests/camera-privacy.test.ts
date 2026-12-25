import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { CallSession, type CallView } from "../src/components/messenger/calls-session";

function track(kind: "audio" | "video") {
  const device = { kind, enabled: true, readyState: "live", stop() { this.readyState = "ended"; } };
  return device as MediaStreamTrack;
}

function stream(...initial: MediaStreamTrack[]) {
  const tracks = new Set(initial);
  return {
    getTracks: () => [...tracks],
    getVideoTracks: () => [...tracks].filter(item => item.kind === "video"),
    getAudioTracks: () => [...tracks].filter(item => item.kind === "audio"),
    addTrack(item: MediaStreamTrack) { tracks.add(item); },
    removeTrack(item: MediaStreamTrack) { tracks.delete(item); },
  } as MediaStream;
}

function meeting(t: TestContext, video = true) {
  const permission = Promise.withResolvers<MediaStream>();
  const requests: MediaStreamConstraints[] = [];
  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const mediaDevices = { getUserMedia(options: MediaStreamConstraints) {
    requests.push(options);
    return permission.promise;
  } };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "navigator", previous);
    else Reflect.deleteProperty(globalThis, "navigator");
  });
  const mic = track("audio"), camera = track("video"), screen = track("video");
  const local = video ? stream(mic, camera) : stream(mic);
  let view: CallView;
  const session = new CallSession("chat", video, "Team", undefined, next => { view = next; }, () => {});
  // Start with devices already attached, without opening a browser or signaling connection.
  session["update"]({ local, display: stream(screen), started: Date.now(), status: "Connected" });
  return { session, mic, camera, screen, local, requests, permission, view: () => view };
}

test("Camera Off immediately releases the webcam while a muted microphone and screen share stay live", async t => {
  const { session, camera, local, mic, screen, view } = meeting(t);
  session.toggleMute();
  const turningOff = session.toggleCamera();
  assert.equal(camera.readyState, "ended");
  assert.deepEqual(local.getVideoTracks(), []);
  await turningOff;
  assert.equal(view().camera, false);
  assert.deepEqual(local.getAudioTracks(), [mic]);
  assert.equal(mic.readyState, "live");
  assert.equal(mic.enabled, false);
  assert.equal(screen.readyState, "live");
  assert.deepEqual(view().display?.getVideoTracks(), [screen]);
});

for (const leave of [true, false]) {
  const action = leave ? "leaving the meeting" : "canceling Camera On";
  test(action + " during a permission prompt releases a late webcam without publishing it", async t => {
    const { session, local, permission, requests, view } = meeting(t);
    await session.toggleCamera();
    const starting = session.toggleCamera();
    const canceling = leave ? session.end() : session.toggleCamera();
    const late = track("video");
    permission.resolve(stream(late));
    await Promise.all([starting, canceling]);
    assert.equal(requests.length, 1);
    assert(requests[0].video && !requests[0].audio);
    assert.equal(late.readyState, "ended");
    assert.deepEqual(local.getVideoTracks(), []);
    assert.equal(view().camera, false);
  });
}

test("losing a restarted camera leaves the meeting connected without requesting it again", async t => {
  const { session, permission, requests, view, mic, screen } = meeting(t);
  await session.toggleCamera();
  const replacement = track("video");
  permission.resolve(stream(replacement));
  await session.toggleCamera();
  assert.equal(view().camera, true);
  replacement.onended?.(new Event("ended"));
  assert.equal(view().camera, false);
  assert.equal(requests.length, 1);
  assert.equal(mic.readyState, "live");
  assert.equal(screen.readyState, "live");
  assert.equal(view().status, "Connected");
});

test("a voice meeting cannot activate the camera, including while sharing a screen", async t => {
  const { session, permission, requests, view, screen } = meeting(t, false);
  permission.resolve(stream(track("video")));
  await session.toggleCamera();
  assert.equal(requests.length, 0);
  assert.equal(view().camera, false);
  assert.equal(screen.readyState, "live");
});
