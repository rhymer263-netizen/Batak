// Dosya gerektirmeyen küçük ses efektleri (WebAudio)

let ctx = null;
let muted = false;
try {
  muted = localStorage.getItem('batak.muted') === '1';
} catch {
  /* gizli sekme */
}

function ac() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function tone(freq, dur = 0.1, { type = 'sine', vol = 0.07, delay = 0, slide = 0 } = {}) {
  if (muted) return;
  const a = ac();
  if (!a) return;
  const t0 = a.currentTime + delay;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(a.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

function noise(dur = 0.06, vol = 0.05) {
  if (muted) return;
  const a = ac();
  if (!a) return;
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  const src = a.createBufferSource();
  src.buffer = buf;
  const f = a.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = 1800;
  const g = a.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(a.destination);
  src.start();
}

export const sound = {
  get muted() {
    return muted;
  },
  toggle() {
    muted = !muted;
    try {
      localStorage.setItem('batak.muted', muted ? '1' : '0');
    } catch {
      /* yoksay */
    }
    if (!muted) this.click();
    return muted;
  },
  unlock() {
    if (!muted) ac();
  },
  click() {
    tone(520, 0.05, { type: 'triangle', vol: 0.04 });
  },
  card() {
    noise(0.07, 0.09);
  },
  turn() {
    tone(660, 0.12, { vol: 0.06 });
    tone(880, 0.16, { vol: 0.06, delay: 0.12 });
  },
  win() {
    tone(523, 0.1, { type: 'triangle', vol: 0.05 });
    tone(784, 0.16, { type: 'triangle', vol: 0.05, delay: 0.09 });
  },
  bad() {
    tone(220, 0.16, { type: 'square', vol: 0.03, slide: -60 });
  },
  chat() {
    tone(980, 0.06, { vol: 0.03 });
  },
  fanfare() {
    [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.18, { type: 'triangle', vol: 0.05, delay: i * 0.12 }));
  },
};
