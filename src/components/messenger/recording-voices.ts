export type Voice = { speaker: string; startMs: number; audio: Blob };
type Samples = Int16Array<ArrayBuffer>;
export const voiceRate = 16_000;

// PCM16 mono. The server verifies this fixed format before forwarding any audio.
export function voiceWave(samples: Samples[]) {
  const length = samples.reduce((n, block) => n + block.byteLength, 0);
  const header = new DataView(new ArrayBuffer(44));
  header.setUint32(0, 0x52494646); // RIFF
  header.setUint32(4, 36 + length, true);
  header.setUint32(8, 0x57415645); // WAVE
  header.setUint32(12, 0x666d7420); // fmt
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, voiceRate, true);
  header.setUint32(28, voiceRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(36, 0x64617461); // data
  header.setUint32(40, length, true);
  return new Blob([header, ...samples], { type: "audio/wav" });
}

type Turn = { speaker: string; startMs: number; samples: Samples[]; length: number; quiet: number; voiced: number };
type Mic = { speaker: string; lead: Samples[]; turn?: Turn };

// Every input shares the audio context's frame clock. Start times reflect the
// first audible sample block, even when two microphones overlap or finish out of order.
export class VoiceTurns {
  private mics: Mic[];
  private turns: Turn[] = [];
  private firstFrame?: number;
  bytes = 0;

  constructor(speakers: string[]) {
    this.mics = speakers.map(speaker => ({ speaker, lead: [] }));
  }

  get full() {
    // Allow room for every microphone to start a new turn in the next render quantum.
    return this.turns.length + this.mics.length > 100;
  }

  add(frame: number, inputs: (Float32Array | undefined)[]) {
    this.firstFrame ??= frame;
    const startMs = Math.round((frame - this.firstFrame) * 1000 / voiceRate);
    inputs.forEach((input, index) => {
      const mic = this.mics[index];
      if (!input) {
        mic.turn = undefined;
        mic.lead.length = 0;
        return;
      }
      let energy = 0;
      const samples = new Int16Array(input.length);
      for (let i = 0; i < input.length; i++) {
        const value = input[i];
        energy += value * value;
        samples[i] = Math.max(-32768, Math.min(32767, Math.round(value * 32768)));
      }
      const audible = energy > input.length * 0.004 ** 2;
      if (!mic.turn) {
        if (!audible) {
          // Preserve quiet consonants immediately before a speaker's first word.
          mic.lead.push(samples);
          if (mic.lead.length * samples.length > voiceRate * 0.16) mic.lead.shift();
          return;
        }
        const length = mic.lead.reduce((n, block) => n + block.length, 0);
        mic.turn = { speaker: mic.speaker, startMs, samples: mic.lead, length, quiet: 0, voiced: 0 };
        mic.lead = [];
        this.turns.push(mic.turn);
        this.bytes += 44 + length * 2;
      }
      const turn = mic.turn;
      turn.samples.push(samples);
      turn.length += samples.length;
      turn.quiet = audible ? 0 : turn.quiet + samples.length;
      if (audible) turn.voiced += samples.length;
      this.bytes += samples.byteLength;
      if (turn.quiet >= voiceRate * 0.6 || turn.length >= voiceRate * 30) mic.turn = undefined;
    });
  }

  finish(): Voice[] {
    return this.turns.filter(turn => turn.voiced >= voiceRate * 0.04).map(({ speaker, startMs, samples, length }) => {
      if (length < voiceRate / 4) samples.push(new Int16Array(voiceRate / 4 - length));
      return { speaker, startMs, audio: voiceWave(samples) };
    });
  }
}
