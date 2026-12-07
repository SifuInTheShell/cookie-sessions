import WheelPainter from './vendor/wheel-of-names/WheelPainter.js';

export const SPIN_DURATION_MS = 10000;

// Wheel backgrounds a host can pick per evening. Sources and licenses: assets/IMAGE-CREDITS.md.
export const WHEEL_THEMES = {
  cookie: { label: 'Chocolate chip cookie', file: 'chocolate-chip-cookie.jpg', emoji: '🍪' },
  pumpkin: { label: 'Halloween pumpkin', file: 'wheel-pumpkin.jpg', emoji: '🎃' },
  vinyl: { label: 'Vinyl record', file: 'wheel-vinyl.jpg', emoji: '💿' },
  christmas: { label: 'Christmas', file: 'wheel-christmas.jpg', emoji: '🎄' },
  donut: { label: 'Donut', file: 'wheel-donut.jpg', emoji: '🍩' },
  pizza: { label: 'Pizza', file: 'wheel-pizza.jpg', emoji: '🍕' }
};
export function themeKey(key) { return Object.hasOwn(WHEEL_THEMES, key) ? key : 'cookie'; }
const TAU = Math.PI * 2;

// Rejection sampling gives every queued track the same probability.
export function randomIndex(length, random = crypto) {
  if (!Number.isInteger(length) || length < 1 || length > 200) throw Error('Invalid wheel entry count.');
  const limit = Math.floor(0x100000000 / length) * length;
  const buffer = new Uint32Array(1);
  do { random.getRandomValues(buffer); } while (buffer[0] >= limit);
  return buffer[0] % length;
}

export function createSpinPlan(tracks, now = Date.now(), random = crypto) {
  const index = randomIndex(tracks.length, random);
  const buffer = new Uint32Array(1);
  random.getRandomValues(buffer);
  const sector = TAU / tracks.length;
  // Original renderer places slice zero at the right-hand pointer.
  // Stop safely inside the selected slice, away from boundary rounding.
  const offset = (buffer[0] / 0x100000000 - .5) * sector * .7;
  return {
    spinTargetId: tracks[index].id,
    spinTracks: tracks.map(t => ({ id: t.id, title: t.title })),
    spinStartedAt: now,
    spinDurationMs: SPIN_DURATION_MS,
    spinFinalAngle: TAU * 7 + index * sector + offset
  };
}

export function spinAngle(plan, now = Date.now()) {
  const progress = Math.max(0, Math.min(1, (now - plan.spinStartedAt) / plan.spinDurationMs));
  return plan.spinFinalAngle * (1 - Math.pow(1 - progress, 4));
}

export function indexAtPointer(angle, count) {
  const normalized = ((angle % TAU) + TAU) % TAU;
  return Math.round(normalized / (TAU / count)) % count;
}

export class CookieWheel {
  constructor(canvas, repaint) {
    this.context = canvas.getContext('2d');
    this.painter = new WheelPainter();
    this.key = '';
    this.repaint = repaint;
    this.cover = '';
    // Settings copied from the user's saved q8g-7gj cookie wheel.
    this.config = {
      type: 'image', hubSize: 'S', isAdvanced: false, drawOutlines: false,
      pageBackgroundColor: '#291d18',
      getCoverImage: () => this.cover,
      getWheelImage: () => null,
      getCoalescedColors: () => ['#5DADE2', '#82E0AA', '#F7DC6F', '#AF7AC5']
    };
    this.setTheme('cookie');
  }

  // Swaps the background picture; the next draw uses it, and a first load repaints when it arrives.
  setTheme(key) {
    const url = new URL(`./assets/${WHEEL_THEMES[themeKey(key)].file}`, import.meta.url).href;
    if (url === this.cover) return;
    this.cover = url;
    const images = this.painter.imageCache.images;
    if (!images[url]) {
      const image = new Image();
      image.onload = () => this.repaint();
      images[url] = image;
      image.src = url;
    }
  }

  draw(tracks, angle = 0) {
    const entries = tracks.length ? tracks.map(t => ({ text: t.title })) : [{ text: 'Add songs to spin' }];
    const key = JSON.stringify(entries);
    if (key !== this.key) { this.key = key; this.painter.refresh(); }
    this.painter.draw(this.context, angle, entries, entries, this.config, false);
  }
}

// The fortune-wheel clack: a wood-block "tok" each time a slice edge passes the pointer, so the knocks
// slow down with the wheel, and a small chime when it lands. Both are made in the browser (Web Audio),
// no audio files. Browsers allow sound only after a click or key press on the page, so unlock() is
// called from the first one. Without Web Audio (or muted) everything is silent.
export class WheelSound {
  constructor(createContext = () => {
    const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
    return Ctx ? new Ctx() : null;
  }) {
    this.createContext = createContext;
    this.ctx = null;
    this.muted = false;
    this.spinId = '';
    this.slice = null;
    this.lastClack = -1;
    this.landedId = '';
  }

  get available() { return !!(globalThis.AudioContext || globalThis.webkitAudioContext); }
  get ready() { return !this.muted && this.ctx?.state === 'running'; }

  unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      this.ctx = this.createContext();
      if (!this.ctx) return;
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      this.master.connect(this.ctx.destination);
      // The stick's contact: a few hundred samples of fading noise.
      this.click = this.ctx.createBuffer(1, 600, this.ctx.sampleRate);
      const data = this.click.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    }
    // A browser that still refuses (no click yet) just stays silent; the caller re-reads `ready`.
    if (this.ctx.state === 'suspended') return this.ctx.resume?.().catch(() => {});
  }

  // Called with the wheel's angle on every animation frame of a spin.
  follow(spinId, angle, slices) {
    if (spinId !== this.spinId) { this.spinId = spinId; this.slice = null; this.lastClack = -1; }
    if (!(slices > 0)) return;
    // Slice edges sit half a slice either side of the pointer (see indexAtPointer).
    const slice = Math.round(angle / (TAU / slices));
    if (this.slice !== null && slice !== this.slice && this.ready) {
      const now = this.ctx.currentTime;
      // At full speed edges pass faster than ears can separate; one click per 28 ms is plenty.
      if (now - this.lastClack >= 0.028) { this.clack(now); this.lastClack = now; }
    }
    this.slice = slice;
  }

  land(spinId) {
    if (this.landedId === spinId) return;
    this.landedId = spinId;
    if (this.ready) this.chime(this.ctx.currentTime);
  }

  // A wood block: two short wooden resonances and a soft click, no metallic ring. The pitch moves a few
  // percent each time so a fast run does not sound like a machine gun. (Chosen by ear as "D" in the tuner.)
  clack(when) {
    const ctx = this.ctx;
    const base = 520 * (0.95 + Math.random() * 0.1);
    for (const [freq, amp, decay] of [[base, 0.7, 0.045], [base * 2.4, 0.25, 0.02]]) {
      const tone = ctx.createOscillator();
      tone.type = 'sine'; tone.frequency.value = freq;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(amp, when + 0.001);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + decay);
      tone.connect(gain).connect(this.master);
      tone.start(when); tone.stop(when + decay + 0.01);
    }
    const contact = ctx.createBufferSource();
    contact.buffer = this.click;
    const soften = ctx.createBiquadFilter();
    soften.type = 'lowpass'; soften.frequency.value = 2500;
    const level = ctx.createGain();
    level.gain.value = 0.35;
    contact.connect(soften).connect(level).connect(this.master);
    contact.start(when);
  }

  // Two soft bell tones when the wheel comes to rest.
  chime(when) {
    for (const [freq, delay] of [[1046.5, 0.05], [1568, 0.17]]) {
      const tone = this.ctx.createOscillator();
      tone.type = 'sine'; tone.frequency.value = freq;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, when + delay);
      gain.gain.exponentialRampToValueAtTime(0.28, when + delay + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + delay + 0.9);
      tone.connect(gain).connect(this.master);
      tone.start(when + delay); tone.stop(when + delay + 1);
    }
  }
}
