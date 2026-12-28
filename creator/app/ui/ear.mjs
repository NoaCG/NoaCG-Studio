// Hands the sound of the microphone on, twenty times a second.
const PIECE = 800;
registerProcessor('ear', class extends AudioWorkletProcessor {
  #piece = new Float32Array(PIECE);
  #full = 0;
  process([[sound]]) {
    if (!sound) return true;
    for (const value of sound) {
      this.#piece[this.#full++] = value;
      if (this.#full < PIECE) continue;
      this.port.postMessage(this.#piece);
      this.#piece = new Float32Array(PIECE);
      this.#full = 0;
    }
    return true;
  }
});
