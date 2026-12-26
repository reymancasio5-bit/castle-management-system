// One mono input per microphone. Only samples and the shared clock cross the
// audio thread boundary. Mixing for the playable video runs on a separate branch.
class CastleVoices extends AudioWorkletProcessor {
  process(inputs) {
    this.port.postMessage({ frame: currentFrame, inputs: inputs.map(channels => channels[0]) });
    return true;
  }
}

registerProcessor("castle-voices", CastleVoices);
