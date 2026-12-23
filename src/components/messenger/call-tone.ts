// Create the caller's audio context in the click handler, before device
// permission and signaling await their results. Some browsers require this.
export function callTone(outgoing: boolean) {
  let audio: AudioContext;
  try {
    audio = new AudioContext();
    void audio.resume().catch(() => {});
  } catch {
    return; // The visual call status still works without Web Audio.
  }
  let timer: ReturnType<typeof setInterval> | undefined;
  function play() {
    if (audio.state !== "running" || (!outgoing && !document.hasFocus())) return;
    const notes = outgoing ? [[0, 440], [0, 480]] : [[0, 523], [0.17, 659], [0.34, 784]];
    for (const [offset, frequency] of notes) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const start = audio.currentTime + offset;
      const end = start + (outgoing ? 1.45 : 0.6);
      tone.frequency.value = frequency;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(outgoing ? 0.026 : 0.045, start + 0.03);
      if (outgoing) volume.gain.setValueAtTime(0.026, end - 0.08);
      volume.gain.exponentialRampToValueAtTime(0.0001, end);
      tone.connect(volume).connect(audio.destination);
      tone.start(start);
      tone.stop(end);
    }
  }
  return {
    start() {
      if (audio.state === "running") play();
      else void audio.resume().then(play).catch(() => {});
      timer = setInterval(play, outgoing ? 4200 : 3600);
    },
    stop() {
      clearInterval(timer);
      void audio.close().catch(() => {});
    },
  };
}
