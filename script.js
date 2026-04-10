/**
 * StringFlow — Web Guitar Simulator v2
 * Premium interactive guitar with Karplus-Strong synthesis,
 * particle effects, spectrum analysis, and cinematic visuals
 */

// ============================================
// Audio Engine (Karplus-Strong)
// ============================================
class GuitarAudioEngine {
    constructor() {
        this.ctx = null;
        this.masterGain = null;
        this.dryGain = null;
        this.reverbGain = null;
        this.convolver = null;
        this.analyser = null;
        this.volume = 0.7;
        this.reverbMix = 0.4;
        this.guitarType = 'acoustic';
        this.initialized = false;
    }

    async init() {
        if (this.initialized) return;
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.volume;

        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 2048;
        this.analyser.smoothingTimeConstant = 0.82;

        this.dryGain = this.ctx.createGain();
        this.dryGain.gain.value = 1 - this.reverbMix;

        this.reverbGain = this.ctx.createGain();
        this.reverbGain.gain.value = this.reverbMix;
        this.convolver = this.ctx.createConvolver();
        this.convolver.buffer = this._createReverbIR(2.8, 2.8);

        this.masterGain.connect(this.dryGain);
        this.masterGain.connect(this.reverbGain);
        this.dryGain.connect(this.analyser);
        this.reverbGain.connect(this.convolver);
        this.convolver.connect(this.analyser);
        this.analyser.connect(this.ctx.destination);

        this.initialized = true;
    }

    _createReverbIR(duration, decay) {
        const sr = this.ctx.sampleRate;
        const len = sr * duration;
        const buf = this.ctx.createBuffer(2, len, sr);
        for (let ch = 0; ch < 2; ch++) {
            const d = buf.getChannelData(ch);
            for (let i = 0; i < len; i++) {
                d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
            }
        }
        return buf;
    }

    setVolume(v) {
        this.volume = v;
        if (this.masterGain) this.masterGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.01);
    }

    setReverbMix(v) {
        this.reverbMix = v;
        if (this.dryGain) this.dryGain.gain.setTargetAtTime(1 - v, this.ctx.currentTime, 0.01);
        if (this.reverbGain) this.reverbGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.01);
    }

    setGuitarType(type) { this.guitarType = type; }

    pluck(frequency, stringIndex = 0) {
        if (!this.initialized || frequency < 20) return;

        const sr = this.ctx.sampleRate;
        const params = this._getParams();
        const dur = params.duration;
        const samples = Math.round(sr * dur);
        const delayLen = Math.round(sr / frequency);
        if (delayLen < 2) return;

        const buf = this.ctx.createBuffer(1, samples, sr);
        const data = buf.getChannelData(0);

        // Initial excitation
        for (let i = 0; i < delayLen; i++) {
            let n = Math.random() * 2 - 1;
            if (this.guitarType === 'nylon') {
                n = n * 0.65 + Math.sin(2 * Math.PI * i / delayLen) * 0.35;
            } else if (this.guitarType === 'electric') {
                n = Math.sign(n) * Math.pow(Math.abs(n), 0.6);
            }
            data[i] = n * params.amp;
        }

        // KS loop
        let prev = 0;
        for (let i = delayLen; i < samples; i++) {
            const j = i - delayLen;
            const avg = params.blend * data[j] + (1 - params.blend) * (data[j + 1] || data[j]);
            const filt = params.bright * avg + (1 - params.bright) * prev;
            prev = filt;
            data[i] = filt * params.decay;
        }

        // Envelope
        const atkSamples = params.attack * sr;
        const relStart = samples * 0.65;
        for (let i = 0; i < samples; i++) {
            if (i < atkSamples) data[i] *= i / atkSamples;
            if (i > relStart) {
                const p = (i - relStart) / (samples - relStart);
                data[i] *= 1 - p * p;
            }
        }

        // Body resonance for acoustic/nylon
        if (this.guitarType !== 'electric') {
            const resFreqs = [82, 165, 330];
            const amt = params.body;
            for (const rf of resFreqs) {
                const omega = 2 * Math.PI * rf / sr;
                for (let i = 0; i < data.length; i++) {
                    data[i] += Math.sin(omega * i) * amt * Math.exp(-i / (sr * 0.25)) * data[i];
                }
            }
        }

        const source = this.ctx.createBufferSource();
        source.buffer = buf;

        const eq = this.ctx.createBiquadFilter();
        eq.type = 'peaking';
        eq.frequency.value = frequency * 2;
        eq.Q.value = 1;
        eq.gain.value = params.eqGain;

        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -18;
        comp.knee.value = 10;
        comp.ratio.value = 4;
        comp.attack.value = 0.002;
        comp.release.value = 0.08;

        source.connect(eq);
        eq.connect(comp);
        comp.connect(this.masterGain);

        source.start(this.ctx.currentTime);
        source.stop(this.ctx.currentTime + dur);
        return source;
    }

    _getParams() {
        switch (this.guitarType) {
            case 'electric':
                return { amp: 1.0, blend: 0.5, decay: 0.9993, bright: 0.96, attack: 0.001, eqGain: 5, body: 0, duration: 3.5 };
            case 'nylon':
                return { amp: 0.8, blend: 0.52, decay: 0.9975, bright: 0.62, attack: 0.004, eqGain: -2, body: 0.15, duration: 2.5 };
            default:
                return { amp: 0.9, blend: 0.5, decay: 0.9985, bright: 0.78, attack: 0.002, eqGain: 2, body: 0.1, duration: 2.2 };
        }
    }

    strum(frequencies, direction = 'down') {
        if (!this.initialized) return;
        const delay = 35;
        const freqs = direction === 'down' ? frequencies : [...frequencies].reverse();
        freqs.forEach((freq, i) => {
            if (freq > 0) setTimeout(() => this.pluck(freq, i), i * delay);
        });
    }
}

// ============================================
// Note System
// ============================================
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const OPEN_STRINGS = {
    6: 82.41,  5: 110.00, 4: 146.83,
    3: 196.00, 2: 246.94, 1: 329.63,
};

const STRING_COLORS = {
    6: '#ef4444', 5: '#f97316', 4: '#eab308',
    3: '#22c55e', 2: '#3b82f6', 1: '#a855f7',
};

function getFreq(s, f) { return OPEN_STRINGS[s] * Math.pow(2, f / 12); }

function getNoteName(freq) {
    const semi = 12 * Math.log2(freq / 440) + 69;
    const idx = Math.round(semi) % 12;
    const oct = Math.floor(Math.round(semi) / 12) - 1;
    return { name: NOTE_NAMES[idx < 0 ? idx + 12 : idx], octave: oct };
}

const KEY_MAP = {
    '1': {s:6,f:0}, '2': {s:5,f:0}, '3': {s:4,f:0}, '4': {s:3,f:0}, '5': {s:2,f:0}, '6': {s:1,f:0},
    'q': {s:6,f:1}, 'w': {s:5,f:1}, 'e': {s:4,f:1}, 'r': {s:3,f:1}, 't': {s:2,f:1}, 'y': {s:1,f:1},
    'a': {s:6,f:2}, 's': {s:5,f:2}, 'd': {s:4,f:2}, 'f': {s:3,f:2}, 'g': {s:2,f:2}, 'h': {s:1,f:2},
    'z': {s:6,f:3}, 'x': {s:5,f:3}, 'c': {s:4,f:3}, 'v': {s:3,f:3}, 'b': {s:2,f:3}, 'n': {s:1,f:3},
};

const CHORDS = {
    'Am': [-1,0,2,2,1,0], 'C': [-1,3,2,0,1,0], 'D': [-1,-1,0,2,3,2], 'Em': [0,2,2,0,0,0],
    'G': [3,2,0,0,0,3], 'F': [1,1,2,3,3,1], 'E': [0,2,2,1,0,0], 'A': [-1,0,2,2,2,0],
};

const CHORD_SHORTCUTS = { 'A':'Am', 'C':'C', 'D':'D', 'E':'Em', 'G':'G', 'F':'F', 'Q':'E', 'S':'A' };

// ============================================
// Particle System
// ============================================
class ParticleSystem {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.particles = [];
        this.ambientParticles = [];
        this.running = false;
        this._resize();
        window.addEventListener('resize', () => this._resize());
        this._initAmbient();
    }

    _resize() {
        this.canvas.width = window.innerWidth;
        this.canvas.height = window.innerHeight;
    }

    _initAmbient() {
        // Create subtle ambient floating particles
        for (let i = 0; i < 40; i++) {
            this.ambientParticles.push({
                x: Math.random() * this.canvas.width,
                y: Math.random() * this.canvas.height,
                vx: (Math.random() - 0.5) * 0.3,
                vy: (Math.random() - 0.5) * 0.3 - 0.1,
                size: Math.random() * 2 + 0.5,
                opacity: Math.random() * 0.15 + 0.03,
                hue: Math.random() * 60 + 15, // orange-ish
            });
        }
    }

    emit(x, y, color, count = 15) {
        for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = Math.random() * 3 + 1;
            this.particles.push({
                x, y,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed - 1,
                size: Math.random() * 4 + 1,
                life: 1,
                decay: Math.random() * 0.02 + 0.015,
                color,
            });
        }
    }

    start() {
        if (this.running) return;
        this.running = true;
        this._loop();
    }

    _loop() {
        if (!this.running) return;
        requestAnimationFrame(() => this._loop());

        const { ctx, canvas } = this;
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        // Ambient particles
        for (const p of this.ambientParticles) {
            p.x += p.vx;
            p.y += p.vy;
            if (p.x < 0) p.x = canvas.width;
            if (p.x > canvas.width) p.x = 0;
            if (p.y < 0) p.y = canvas.height;
            if (p.y > canvas.height) p.y = 0;

            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
            ctx.fillStyle = `hsla(${p.hue}, 80%, 65%, ${p.opacity})`;
            ctx.fill();
        }

        // Burst particles
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            p.x += p.vx;
            p.y += p.vy;
            p.vy += 0.04; // gravity
            p.life -= p.decay;
            p.size *= 0.98;

            if (p.life <= 0 || p.size < 0.2) {
                this.particles.splice(i, 1);
                continue;
            }

            ctx.globalAlpha = p.life;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
            ctx.fillStyle = p.color;
            ctx.shadowColor = p.color;
            ctx.shadowBlur = 8;
            ctx.fill();
            ctx.shadowBlur = 0;
            ctx.globalAlpha = 1;
        }
    }
}

// ============================================
// Visualizers
// ============================================
class DualVisualizer {
    constructor(waveCanvas, specCanvas, analyser) {
        this.waveCanvas = waveCanvas;
        this.waveCtx = waveCanvas.getContext('2d');
        this.specCanvas = specCanvas;
        this.specCtx = specCanvas.getContext('2d');
        this.analyser = analyser;
        this.bufLen = analyser.frequencyBinCount;
        this.timeData = new Uint8Array(this.bufLen);
        this.freqData = new Uint8Array(this.bufLen);
        this.running = false;
        this.smoothFreq = new Float32Array(this.bufLen);
    }

    start() {
        if (this.running) return;
        this.running = true;
        this._draw();
    }

    _draw() {
        if (!this.running) return;
        requestAnimationFrame(() => this._draw());

        this.analyser.getByteTimeDomainData(this.timeData);
        this.analyser.getByteFrequencyData(this.freqData);

        this._drawWaveform();
        this._drawSpectrum();
    }

    _drawWaveform() {
        const c = this.waveCanvas;
        const ctx = this.waveCtx;
        const w = c.width, h = c.height;

        ctx.fillStyle = 'rgba(8, 8, 14, 0.35)';
        ctx.fillRect(0, 0, w, h);

        // Center line
        ctx.strokeStyle = 'rgba(255,255,255,0.02)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w, h / 2);
        ctx.stroke();

        // Waveform glow layer
        const grad = ctx.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, '#ff6b2b');
        grad.addColorStop(0.4, '#ee3f7c');
        grad.addColorStop(0.7, '#b44aed');
        grad.addColorStop(1, '#3b82f6');

        // Draw glow
        ctx.strokeStyle = grad;
        ctx.lineWidth = 3;
        ctx.shadowColor = '#ff6b2b';
        ctx.shadowBlur = 12;
        ctx.beginPath();
        const slice = w / this.bufLen;
        let x = 0;
        for (let i = 0; i < this.bufLen; i++) {
            const v = this.timeData[i] / 128.0;
            const y = (v * h) / 2;
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            x += slice;
        }
        ctx.stroke();

        // Thinner bright core
        ctx.lineWidth = 1.5;
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.beginPath();
        x = 0;
        for (let i = 0; i < this.bufLen; i++) {
            const v = this.timeData[i] / 128.0;
            const y = (v * h) / 2;
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            x += slice;
        }
        ctx.stroke();
    }

    _drawSpectrum() {
        const c = this.specCanvas;
        const ctx = this.specCtx;
        const w = c.width, h = c.height;

        ctx.fillStyle = 'rgba(8, 8, 14, 0.4)';
        ctx.fillRect(0, 0, w, h);

        // Use only lower frequencies (most musical content)
        const barCount = 64;
        const barWidth = w / barCount;
        const step = Math.floor(this.bufLen / barCount / 2);

        for (let i = 0; i < barCount; i++) {
            const rawVal = this.freqData[i * step] / 255;
            // Smooth
            this.smoothFreq[i] += (rawVal - this.smoothFreq[i]) * 0.3;
            const val = this.smoothFreq[i];

            const barH = val * h * 0.85;
            const x = i * barWidth;

            // Color based on position
            const hue = 15 + (i / barCount) * 260; // orange -> pink -> purple -> blue
            const sat = 85;
            const light = 50 + val * 20;

            // Bar
            const barGrad = ctx.createLinearGradient(0, h - barH, 0, h);
            barGrad.addColorStop(0, `hsla(${hue}, ${sat}%, ${light}%, 0.9)`);
            barGrad.addColorStop(1, `hsla(${hue}, ${sat}%, ${light * 0.5}%, 0.4)`);

            ctx.fillStyle = barGrad;
            ctx.shadowColor = `hsla(${hue}, ${sat}%, ${light}%, 0.5)`;
            ctx.shadowBlur = 6;
            
            // Rounded bar
            const bx = x + 1;
            const bw = barWidth - 2;
            const by = h - barH;
            const r = Math.min(bw / 2, 3);
            
            ctx.beginPath();
            ctx.moveTo(bx + r, by);
            ctx.lineTo(bx + bw - r, by);
            ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + r);
            ctx.lineTo(bx + bw, h);
            ctx.lineTo(bx, h);
            ctx.lineTo(bx, by + r);
            ctx.quadraticCurveTo(bx, by, bx + r, by);
            ctx.fill();

            // Bright cap
            if (barH > 4) {
                ctx.fillStyle = `hsla(${hue}, ${sat}%, 80%, 0.8)`;
                ctx.shadowBlur = 0;
                ctx.fillRect(bx, by, bw, 2);
            }
        }
        ctx.shadowBlur = 0;
    }
}

// ============================================
// Floating Notes
// ============================================
class FloatingNotes {
    constructor(container) {
        this.container = container;
        this.symbols = ['♪', '♫', '♩', '♬', '🎵', '🎶'];
    }

    emit(x) {
        const el = document.createElement('div');
        el.classList.add('floating-note');
        el.textContent = this.symbols[Math.floor(Math.random() * this.symbols.length)];
        el.style.left = (x || Math.random() * window.innerWidth) + 'px';
        el.style.bottom = '10%';
        el.style.fontSize = (Math.random() * 14 + 12) + 'px';
        this.container.appendChild(el);
        setTimeout(() => el.remove(), 4000);
    }
}

// ============================================
// UI Controller
// ============================================
class GuitarUI {
    constructor(engine) {
        this.engine = engine;
        this.visualizer = null;
        this.particles = null;
        this.floatingNotes = null;
        this.activeKeys = new Set();
        this.noteTimeout = null;
        this._bind();
        this._events();
    }

    _bind() {
        this.noteDisplay = document.getElementById('note-display');
        this.ringProgress = document.getElementById('ring-progress');
        this.waveCanvas = document.getElementById('waveform-canvas');
        this.specCanvas = document.getElementById('spectrum-canvas');
        this.particleCanvas = document.getElementById('particle-canvas');
        this.ambientBg = document.getElementById('ambient-bg');
        this.volumeSlider = document.getElementById('volume-slider');
        this.volumeValue = document.getElementById('volume-value');
        this.volumeFill = document.getElementById('volume-fill');
        this.reverbSlider = document.getElementById('reverb-slider');
        this.reverbValue = document.getElementById('reverb-value');
        this.reverbFill = document.getElementById('reverb-fill');
        this.floatingContainer = document.getElementById('floating-notes');
        this.pluckEffects = document.getElementById('pluck-effects');
    }

    _events() {
        // Audio init on first interaction
        const initOnce = async (e) => {
            await this.engine.init();
            this._startSystems();
            document.removeEventListener('click', initOnce);
            document.removeEventListener('keydown', initOnceKey);
        };
        const initOnceKey = async (e) => {
            await this.engine.init();
            this._startSystems();
            document.removeEventListener('keydown', initOnceKey);
            document.removeEventListener('click', initOnce);
            this._handleKeyDown(e);
        };
        document.addEventListener('click', initOnce);
        document.addEventListener('keydown', initOnceKey);

        // Keyboard
        document.addEventListener('keydown', (e) => this._handleKeyDown(e));
        document.addEventListener('keyup', (e) => this._handleKeyUp(e));

        // Volume
        this.volumeSlider.addEventListener('input', (e) => {
            const v = e.target.value;
            this.engine.setVolume(v / 100);
            this.volumeValue.textContent = v;
            this.volumeFill.style.width = v + '%';
        });

        // Reverb
        this.reverbSlider.addEventListener('input', (e) => {
            const v = e.target.value;
            this.engine.setReverbMix(v / 100);
            this.reverbValue.textContent = v;
            this.reverbFill.style.width = v + '%';
        });

        // Guitar type
        document.querySelectorAll('.type-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.type-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                this.engine.setGuitarType(btn.dataset.type);
            });
        });

        // Chord buttons
        document.querySelectorAll('.chord-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                await this.engine.init();
                this._startSystems();
                this._playChord(btn.dataset.chord);
                btn.classList.add('active');
                setTimeout(() => btn.classList.remove('active'), 600);
            });
        });

        // Key cells (mouse)
        document.querySelectorAll('.key-cell').forEach(cell => {
            cell.addEventListener('mousedown', async () => {
                await this.engine.init();
                this._startSystems();
                this._triggerNote(cell.dataset.key);
            });
            cell.addEventListener('mouseup', () => this._releaseNote(cell.dataset.key));
            cell.addEventListener('mouseleave', () => this._releaseNote(cell.dataset.key));
        });

        // SVG string clicks
        for (let i = 1; i <= 6; i++) {
            const line = document.getElementById(`svg-string-${i}`);
            if (line) {
                line.style.cursor = 'pointer';
                line.style.pointerEvents = 'stroke';
                line.addEventListener('click', async (e) => {
                    await this.engine.init();
                    this._startSystems();
                    const freq = OPEN_STRINGS[i];
                    this.engine.pluck(freq, i);
                    this._vibrateString(i);
                    this._showNote(freq);
                    this._emitStringParticles(i, e);
                    this._emitPluckRing(i);
                    this._pulseBackground();
                    if (Math.random() > 0.5) this.floatingNotes?.emit(e.clientX);
                });
            }
        }

        // Resize canvases
        this._resizeCanvases();
        window.addEventListener('resize', () => this._resizeCanvases());
    }

    _startSystems() {
        if (!this.visualizer && this.engine.analyser) {
            this.visualizer = new DualVisualizer(this.waveCanvas, this.specCanvas, this.engine.analyser);
            this.visualizer.start();
        }
        if (!this.particles) {
            this.particles = new ParticleSystem(this.particleCanvas);
            this.particles.start();
        }
        if (!this.floatingNotes) {
            this.floatingNotes = new FloatingNotes(this.floatingContainer);
        }
    }

    _resizeCanvases() {
        const dpr = window.devicePixelRatio || 1;
        [this.waveCanvas, this.specCanvas].forEach(c => {
            const rect = c.parentElement.getBoundingClientRect();
            c.width = rect.width * dpr;
            c.height = (c === this.specCanvas ? 70 : 55) * dpr;
            c.style.width = rect.width + 'px';
            c.style.height = (c === this.specCanvas ? 70 : 55) + 'px';
            c.getContext('2d').scale(dpr, dpr);
        });
    }

    _handleKeyDown(e) {
        if (e.repeat) return;
        const key = e.key.toLowerCase();

        if (key === ' ') {
            e.preventDefault();
            this._strumAll();
            return;
        }

        if (e.shiftKey) {
            const upper = e.key.toUpperCase();
            if (CHORD_SHORTCUTS[upper]) {
                e.preventDefault();
                this._playChord(CHORD_SHORTCUTS[upper]);
                return;
            }
        }

        if (KEY_MAP[key]) {
            e.preventDefault();
            this._triggerNote(key);
        }
    }

    _handleKeyUp(e) {
        const key = e.key.toLowerCase();
        if (KEY_MAP[key]) this._releaseNote(key);
    }

    _triggerNote(key) {
        const m = KEY_MAP[key];
        if (!m) return;
        const freq = getFreq(m.s, m.f);

        this.activeKeys.add(key);
        this.engine.pluck(freq, m.s);

        // Visuals
        this._activateKey(key);
        this._vibrateString(m.s);
        this._showNote(freq);
        this._animateRing(freq);
        this._pulseBackground();
        this._emitPluckRing(m.s);

        // Particles at key cell position
        const cell = document.querySelector(`.key-cell[data-key="${key}"]`);
        if (cell && this.particles) {
            const rect = cell.getBoundingClientRect();
            this.particles.emit(
                rect.left + rect.width / 2,
                rect.top + rect.height / 2,
                STRING_COLORS[m.s],
                10
            );
        }

        // Floating note occasionally
        if (Math.random() > 0.6 && this.floatingNotes) {
            const cell2 = document.querySelector(`.key-cell[data-key="${key}"]`);
            if (cell2) this.floatingNotes.emit(cell2.getBoundingClientRect().left);
        }
    }

    _releaseNote(key) {
        this.activeKeys.delete(key);
        this._deactivateKey(key);
    }

    _playChord(name) {
        const frets = CHORDS[name];
        if (!frets) return;
        const strings = [6, 5, 4, 3, 2, 1];
        const freqs = frets.map((f, i) => f >= 0 ? getFreq(strings[i], f) : 0);

        this.engine.strum(freqs);

        frets.forEach((f, i) => {
            if (f >= 0) {
                setTimeout(() => this._vibrateString(strings[i]), i * 35);
            }
        });

        this._showChord(name);
        this._animateRing(null, 1);
        this._showStrumFlash();
        this._pulseBackground();

        // Chord button visual
        const btn = document.querySelector(`.chord-btn[data-chord="${name}"]`);
        if (btn) {
            btn.classList.add('active');
            setTimeout(() => btn.classList.remove('active'), 600);
        }

        // Particles explosion
        if (this.particles) {
            const guitarSvg = document.getElementById('guitar-svg');
            if (guitarSvg) {
                const rect = guitarSvg.getBoundingClientRect();
                for (let i = 0; i < 3; i++) {
                    this.particles.emit(
                        rect.left + rect.width * (0.7 + Math.random() * 0.2),
                        rect.top + rect.height * (0.3 + Math.random() * 0.4),
                        STRING_COLORS[strings[i]],
                        8
                    );
                }
            }
        }

        // Floating notes
        if (this.floatingNotes) {
            for (let i = 0; i < 3; i++) {
                setTimeout(() => this.floatingNotes.emit(Math.random() * window.innerWidth), i * 100);
            }
        }
    }

    _strumAll() {
        const freqs = [6,5,4,3,2,1].map(s => OPEN_STRINGS[s]);
        this.engine.strum(freqs);
        for (let i = 1; i <= 6; i++) {
            setTimeout(() => this._vibrateString(i), (6 - i) * 35);
        }
        this._showChord('Strum ↓');
        this._animateRing(null, 1);
        this._showStrumFlash();
        this._pulseBackground();
    }

    // === Visual Methods ===

    _activateKey(key) {
        const cell = document.querySelector(`.key-cell[data-key="${key}"]`);
        if (cell) {
            cell.classList.add('active');
            // Ripple
            const ripple = document.createElement('div');
            ripple.classList.add('ripple-effect');
            const rect = cell.getBoundingClientRect();
            const sz = Math.max(rect.width, rect.height);
            ripple.style.width = ripple.style.height = sz + 'px';
            ripple.style.left = '50%';
            ripple.style.top = '50%';
            ripple.style.marginLeft = -sz / 2 + 'px';
            ripple.style.marginTop = -sz / 2 + 'px';
            cell.appendChild(ripple);
            setTimeout(() => ripple.remove(), 400);
        }
    }

    _deactivateKey(key) {
        const cell = document.querySelector(`.key-cell[data-key="${key}"]`);
        if (cell) cell.classList.remove('active');
    }

    _vibrateString(stringNum) {
        const line = document.getElementById(`svg-string-${stringNum}`);
        if (!line) return;
        line.classList.remove('vibrating');
        void line.offsetWidth;
        line.classList.add('vibrating');
        
        // Animate with transform for smoother effect
        const color = STRING_COLORS[stringNum];
        line.style.filter = `drop-shadow(0 0 6px ${color})`;
        line.style.opacity = '1';
        
        setTimeout(() => {
            line.classList.remove('vibrating');
            line.style.filter = '';
            line.style.opacity = '0.7';
        }, 800);
    }

    _showNote(freq) {
        const { name, octave } = getNoteName(freq);
        this.noteDisplay.innerHTML = `<span class="active-note">${name}<span class="octave">${octave}</span></span>`;
        clearTimeout(this.noteTimeout);
        this.noteTimeout = setTimeout(() => {
            this.noteDisplay.innerHTML = '<span class="note-hint">Press a key<br>to play</span>';
        }, 3000);
    }

    _showChord(name) {
        this.noteDisplay.innerHTML = `<span class="active-note">${name}</span>`;
        clearTimeout(this.noteTimeout);
        this.noteTimeout = setTimeout(() => {
            this.noteDisplay.innerHTML = '<span class="note-hint">Press a key<br>to play</span>';
        }, 3000);
    }

    _animateRing(freq, full = 0) {
        const circle = this.ringProgress;
        if (!circle) return;
        const circumference = 2 * Math.PI * 90; // r=90
        const target = full ? 0 : circumference * (1 - (freq ? Math.min(freq / 700, 1) : 0.5));
        circle.style.strokeDashoffset = target;
        // Reset after a bit
        setTimeout(() => {
            circle.style.strokeDashoffset = circumference;
        }, 1500);
    }

    _pulseBackground() {
        this.ambientBg.classList.add('pulse');
        setTimeout(() => this.ambientBg.classList.remove('pulse'), 200);
    }

    _emitPluckRing(stringNum) {
        const container = this.pluckEffects;
        if (!container) return;
        const color = STRING_COLORS[stringNum];
        const ring = document.createElement('div');
        ring.classList.add('pluck-ring');
        ring.style.borderColor = color;
        ring.style.width = '40px';
        ring.style.height = '40px';
        // Position near the sound hole area
        ring.style.left = '82%';
        ring.style.top = '45%';
        ring.style.marginLeft = '-20px';
        ring.style.marginTop = '-20px';
        container.appendChild(ring);
        setTimeout(() => ring.remove(), 800);
    }

    _emitStringParticles(stringNum, event) {
        if (!this.particles) return;
        this.particles.emit(event.clientX, event.clientY, STRING_COLORS[stringNum], 12);
    }

    _showStrumFlash() {
        const flash = document.createElement('div');
        flash.classList.add('strum-flash');
        document.body.appendChild(flash);
        setTimeout(() => flash.remove(), 500);
    }
}

// ============================================
// Bootstrap
// ============================================
document.addEventListener('DOMContentLoaded', () => {
    const engine = new GuitarAudioEngine();
    const ui = new GuitarUI(engine);
});
