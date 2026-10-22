/* ===== Dribble Mind: app (storage, audio, voice, exercises, runner, views) ===== */
(() => {
  const D = DM;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const now = () => performance.now();
  const rawSleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const fmtSec = (s) => { s = Math.max(0, Math.ceil(s)); return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : String(s); };
  const fmtMs = (ms) => (ms == null ? '—' : ms >= 10000 ? `${(ms / 1000).toFixed(0)} s` : `${(ms / 1000).toFixed(2)} s`);
  const pct = (a, b) => (b ? Math.round((100 * a) / b) : null);
  const IN_CLAUDE = !!(window.claude && typeof window.claude.use === 'function');
  const CAP = window.Capacitor;
  const NATIVE = !!(CAP && typeof CAP.isNativePlatform === 'function' && CAP.isNativePlatform() && typeof CAP.registerPlugin === 'function');
  const NP = NATIVE ? { dn: CAP.registerPlugin('DribbleNative'), ln: CAP.registerPlugin('LocalNotifications'), app: CAP.registerPlugin('App') } : null;
  const nat = (fn) => { if (!NATIVE) return Promise.resolve(null); try { return Promise.resolve(fn(NP)).catch(() => null); } catch (e) { return Promise.resolve(null); } };
  const SPORT = 'basketball';
  const inputMode = () => (Runner.active && Runner.inputOverride) || device.input;

  /* =========================================================
     Settings & storage
     ========================================================= */
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };
  const SR = NATIVE ? null : (window.SpeechRecognition || window.webkitSpeechRecognition);
  const HAS_VOICE = NATIVE || !!SR;

  // Device settings stay on this device (the gym phone and the stats screen want different things).
  const DEVICE_DEFAULTS = {
    theme: 'auto', input: HAS_VOICE && !IN_CLAUDE ? 'voice' : 'tap', tts: true, ttsRate: 1.05, voiceURI: '', sounds: true, baseline: { voice: null, tap: null }, baselineAt: 0,
    muteBeep: true, onDevice: true, btMic: false, darkEyes: true, reminders: { days: [], time: '18:00' },
  };
  const device = Object.assign(clone(DEVICE_DEFAULTS), ls.get('dm.device', {}));
  device.baseline = Object.assign({ voice: null, tap: null }, device.baseline || {});
  device.reminders = Object.assign({ days: [], time: '18:00' }, device.reminders || {});
  const saveDevice = () => ls.set('dm.device', device);

  const defaultProfile = () => ({
    v: 1, sport: SPORT, levels: Object.fromEntries(D.EX_META.map((e) => [e.id, 2])), placementDone: false, adaptive: true,
    moves: D.SPORTS[SPORT].moves.map((m) => m.id), metroBpm: 96, metroRamp: 4, programs: [], updatedAt: 0,
  });

  const state = { view: 'train', statsEx: 'all', profile: defaultProfile(), sessions: [], storeMode: 'local', loading: IN_CLAUDE, confirmWipe: false };

  const Store = {
    db: null, uid: null, dl: null, chain: Promise.resolve(), profTimer: null,
    async init() {
      // local copy first, so the page renders instantly
      const p = ls.get('dm.profile', null);
      if (p) state.profile = Object.assign(defaultProfile(), p);
      state.sessions = ls.get('dm.sessions', []);
      if (NATIVE) {
        const r = await nat((n) => n.dn.readData());
        if (r && r.exists && r.data) {
          try {
            const d = JSON.parse(r.data);
            if (d.profile) state.profile = Object.assign(defaultProfile(), d.profile);
            if (Array.isArray(d.sessions)) state.sessions = D.mergeSessions(d.sessions, state.sessions).merged;
          } catch (e) { /* keep local copy */ }
        } else if (state.sessions.length || p) this.persistNative();
        state.loading = false; return;
      }
      if (!IN_CLAUDE) { state.loading = false; return; }
      try {
        const [db, user, dl] = await Promise.all([window.claude.use('db'), window.claude.use('user'), window.claude.use('downloads')]);
        this.dl = dl;
        const id = user ? await user.id() : null;
        if (db && id) {
          this.db = db; this.uid = id; state.storeMode = 'cloud';
          await this.loadCloud();
          await this.flushPending();
        }
      } catch (e) { /* stay local */ }
      state.loading = false;
    },
    col() { return this.db.collection('data/users/' + this.uid); },
    async loadCloud() {
      try {
        const snap = await this.col().limit(1000).get();
        const sessions = []; let profile = null;
        for (const d of snap.docs) {
          if (!d.exists) continue;
          const v = clone(d.data());
          if (d.id === 'profile') profile = v; else if (d.id.startsWith('s_')) sessions.push(v);
        }
        if (profile) state.profile = Object.assign(defaultProfile(), profile);
        state.sessions = sessions.sort((a, b) => a.ts - b.ts);
        ls.set('dm.cache', { profile: state.profile, sessions: state.sessions });
      } catch (e) {
        const c = ls.get('dm.cache', null);
        if (c) { state.profile = Object.assign(defaultProfile(), c.profile); state.sessions = c.sessions || []; }
      }
    },
    queue(fn) { this.chain = this.chain.then(fn).catch(() => {}); return this.chain; },
    nativeTimer: null,
    persistNative(now_) {
      if (!NATIVE) return;
      clearTimeout(this.nativeTimer);
      const write = () => nat((n) => n.dn.writeData({ data: JSON.stringify({ v: 1, savedAt: Date.now(), profile: state.profile, sessions: state.sessions }) }));
      if (now_) write(); else this.nativeTimer = setTimeout(write, 400);
    },
    saveProfile(immediate) {
      state.profile.updatedAt = Date.now();
      if (state.storeMode !== 'cloud') { ls.set('dm.profile', state.profile); this.persistNative(immediate); return; }
      clearTimeout(this.profTimer);
      const write = () => this.queue(async () => {
        try { await this.col().doc('profile').set(clone(state.profile)); } catch (e) { ls.set('dm.pendingProfile', true); }
      });
      if (immediate) write(); else this.profTimer = setTimeout(write, 1200);
    },
    saveSession(s) {
      const i = state.sessions.findIndex((x) => x.id === s.id);
      if (i >= 0) state.sessions[i] = s; else state.sessions.push(s);
      if (state.storeMode !== 'cloud') { ls.set('dm.sessions', state.sessions); this.persistNative(true); return Promise.resolve(); }
      ls.set('dm.cache', { profile: state.profile, sessions: state.sessions });
      return this.queue(async () => {
        try { await this.col().doc('s_' + s.id).set(clone(s)); this.unpend(s.id); }
        catch (e) { const p = ls.get('dm.pending', []); if (!p.includes(s.id)) p.push(s.id); ls.set('dm.pending', p); }
      });
    },
    unpend(id) { const p = ls.get('dm.pending', []); if (p.includes(id)) ls.set('dm.pending', p.filter((x) => x !== id)); },
    async flushPending() {
      const cache = ls.get('dm.cache', null);
      const pend = ls.get('dm.pending', []);
      if (cache && pend.length) {
        for (const id of pend) {
          const s = (cache.sessions || []).find((x) => x.id === id);
          if (s && !state.sessions.find((x) => x.id === id)) { state.sessions.push(s); await this.saveSession(s); }
          else this.unpend(id);
        }
      }
      if (ls.get('dm.pendingProfile', false)) { ls.del('dm.pendingProfile'); this.saveProfile(true); }
    },
    async importData(obj) {
      if (!obj || obj.app !== 'dribble-mind' || !Array.isArray(obj.sessions)) throw new Error('This is not a Dribble Mind data file.');
      const { added } = D.mergeSessions(state.sessions, obj.sessions);
      for (const s of added) await this.saveSession(s);
      let levels = false;
      if (obj.profile && (obj.profile.updatedAt || 0) > (state.profile.updatedAt || 0)) {
        const keep = { programs: state.profile.programs };
        state.profile = Object.assign(defaultProfile(), obj.profile);
        const ids = new Set(keep.programs.map((p) => p.id));
        state.profile.programs = keep.programs.concat((obj.profile.programs || []).filter((p) => !ids.has(p.id)));
        levels = true;
        this.saveProfile(true);
      }
      state.sessions.sort((a, b) => a.ts - b.ts);
      return { added: added.length, levels };
    },
    exportObj() { return { app: 'dribble-mind', v: 1, exportedAt: Date.now(), from: IN_CLAUDE ? 'claude' : NATIVE ? 'android' : 'phone', profile: state.profile, sessions: state.sessions }; },
    async wipe() {
      if (state.storeMode === 'cloud') {
        for (const s of state.sessions) { try { await this.col().doc('s_' + s.id).delete(); } catch (e) { /* ignore */ } }
        try { await this.col().doc('profile').delete(); } catch (e) { /* ignore */ }
      }
      ['dm.profile', 'dm.sessions', 'dm.cache', 'dm.pending', 'dm.pendingProfile'].forEach(ls.del);
      state.sessions = []; state.profile = defaultProfile();
      this.persistNative(true);
    },
  };

  /* =========================================================
     Sound: beeps + metronome (Web Audio)
     ========================================================= */
  const Sound = {
    ctx: null,
    unlock() {
      try { if (!this.ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) this.ctx = new AC(); } if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); } catch (e) { /* no audio */ }
    },
    tone(freq, dur, type = 'sine', vol = 0.22, delay = 0, force) {
      if ((!device.sounds && !force) || !this.ctx) return;
      const t = this.ctx.currentTime + delay;
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + dur + 0.02);
    },
    good() { this.tone(880, 0.08); this.tone(1320, 0.12, 'sine', 0.18, 0.07); },
    bad() { this.tone(170, 0.25, 'square', 0.09); },
    huh() { this.tone(520, 0.08, 'triangle', 0.15); this.tone(470, 0.1, 'triangle', 0.12, 0.09); },
    cue() { this.tone(1046, 0.07, 'sine', 0.2); },
    tick(acc) { this.tone(acc ? 1750 : 1250, 0.03, 'square', acc ? 0.09 : 0.06, 0, true); },
  };
  const Metro = {
    on: false, bpm: 96, ramp: 0, next: 0, beat: 0, timer: null, startedAt: 0, pausedFor: 0, pauseAt: 0,
    start(bpm, ramp) {
      Sound.unlock(); if (!Sound.ctx) return;
      this.stop(); this.on = true; this.bpm0 = bpm; this.ramp = ramp; this.beat = 0; this.startedAt = Sound.ctx.currentTime; this.pausedFor = 0;
      this.next = Sound.ctx.currentTime + 0.1;
      this.timer = setInterval(() => this.schedule(), 25);
    },
    currentBpm() { if (!Sound.ctx) return 0; const mins = (Sound.ctx.currentTime - this.startedAt - this.pausedFor) / 60; return Math.min(200, this.bpm0 + this.ramp * mins); },
    schedule() {
      if (!this.on || this.paused) return;
      const ctx = Sound.ctx;
      while (this.next < ctx.currentTime + 0.1) {
        const delay = Math.max(0, this.next - ctx.currentTime);
        const acc = this.beat % 4 === 0;
        Sound.tone(acc ? 1750 : 1250, 0.03, 'square', acc ? 0.09 : 0.06, delay, true);
        this.beat++; this.next += 60 / this.currentBpm();
      }
    },
    pause() { if (!this.on || this.paused) return; this.paused = true; this.pauseAt = Sound.ctx.currentTime; },
    resume() { if (!this.on || !this.paused) return; this.paused = false; this.pausedFor += Sound.ctx.currentTime - this.pauseAt; this.next = Sound.ctx.currentTime + 0.1; },
    stop() { this.on = false; this.paused = false; clearInterval(this.timer); this.timer = null; },
  };

  /* =========================================================
     Speech out (TTS)
     ========================================================= */
  const Speaker = {
    voices: [],
    ok: NATIVE || 'speechSynthesis' in window,
    init() {
      if (NATIVE) { this.loadNative(0); return; }
      if (!this.ok) return;
      const load = () => { this.voices = speechSynthesis.getVoices().filter((v) => /^en[-_]/i.test(v.lang)); if (state.view === 'settings' && !Runner.active) render(); };
      load(); try { speechSynthesis.addEventListener('voiceschanged', load); } catch (e) { speechSynthesis.onvoiceschanged = load; }
    },
    async loadNative(tries) {
      const r = await nat((n) => n.dn.getVoices());
      if (r && r.ready) {
        this.langOk = !!r.langOk;
        this.voices = (r.voices || []).map((v) => ({ name: v.name.replace(/^en-us-x-/, 'US ').replace(/-(local|network)$/, (m, k) => (k === 'network' ? ' (online)' : '')), lang: v.lang, voiceURI: v.name, network: v.network }))
          .sort((a, b) => (a.network - b.network) || (/US/i.test(b.lang) - /US/i.test(a.lang)) || a.name.localeCompare(b.name));
        if (state.view === 'settings' && !Runner.active) render();
      } else if (tries < 8) setTimeout(() => this.loadNative(tries + 1), 1200);
    },
    voice() {
      if (NATIVE) return this.voices.find((v) => v.voiceURI === device.voiceURI) || null;
      return this.voices.find((v) => v.voiceURI === device.voiceURI) || this.voices.find((v) => /en[-_]US/i.test(v.lang) && /google/i.test(v.name)) || this.voices.find((v) => /en[-_]US/i.test(v.lang)) || this.voices[0] || null;
    },
    enabled() { return this.ok && device.tts; },
    speak(text, force) {
      if (!this.ok || (!device.tts && !force)) return Promise.resolve(false);
      if (NATIVE) {
        return new Promise((resolve) => {
          let done = false;
          const finish = () => { if (done) return; done = true; Voice.muteUntil = now() + 250; resolve(true); };
          Voice.muteUntil = Infinity;
          NP.dn.speak({ text, rate: device.ttsRate || 1, voice: device.voiceURI || '' }).then(finish, finish);
          setTimeout(finish, 2500 + (text.length * 110) / (device.ttsRate || 1));
        });
      }
      return new Promise((resolve) => {
        let done = false;
        const finish = () => { if (done) return; done = true; Voice.muteUntil = now() + 400; resolve(true); };
        try {
          speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(text);
          const v = this.voice(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
          u.rate = device.ttsRate || 1; u.onend = finish; u.onerror = finish;
          Voice.muteUntil = Infinity;
          speechSynthesis.speak(u);
          setTimeout(finish, 900 + (text.length * 85) / (device.ttsRate || 1));
        } catch (e) { finish(); }
      });
    },
    cancel() {
      if (NATIVE) nat((n) => n.dn.stopSpeaking());
      else try { if (this.ok) speechSynthesis.cancel(); } catch (e) { /* ignore */ }
      Voice.muteUntil = 0;
    },
  };

  /* =========================================================
     Speech in (recognition)
     ========================================================= */
  const WebVoice = {
    want: false, running: false, blocked: false, status: 'off', muteUntil: 0, handler: null, epoch: 0, seen: 0, rec: null, lastError: '',
    get supported() { return !!SR; },
    start() {
      if (!SR || this.blocked) return false;
      this.want = true; if (!this.running) this.spawn(); return true;
    },
    spawn() {
      let r;
      try { r = new SR(); } catch (e) { this.block('unsupported'); return; }
      r.lang = 'en-US'; r.continuous = true; r.interimResults = true; r.maxAlternatives = 3;
      r.onstart = () => { this.running = true; this.setStatus('on'); };
      r.onresult = (e) => {
        const t = now();
        for (let i = e.resultIndex; i < e.results.length; i++) {
          this.seen = Math.max(this.seen, i + 1);
          if (t < this.muteUntil) continue;
          const res = e.results[i];
          const alts = Array.from(res).map((a) => a.transcript).filter(Boolean);
          if (!alts.length) continue;
          if (this.handler) this.handler({ text: alts[0], alts, final: res.isFinal, t, idx: i, epoch: this.epoch });
        }
      };
      r.onerror = (e) => {
        this.lastError = e.error;
        if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(e.error)) this.block(e.error);
        else if (e.error === 'network') this.setStatus('err');
      };
      r.onend = () => {
        this.running = false; this.epoch++; this.seen = 0;
        if (this.want && !this.blocked) setTimeout(() => { if (this.want && !this.running) this.spawn(); }, 120);
        else this.setStatus('off');
      };
      this.rec = r;
      try { r.start(); } catch (e) { /* already started */ }
    },
    block(reason) {
      this.blocked = true; this.want = false; this.setStatus('err');
      if (Runner.active) Runner.onVoiceBlocked(reason);
    },
    stop() { this.want = false; try { this.rec && this.rec.abort(); } catch (e) { /* ignore */ } },
    setStatus(s) {
      this.status = s; const el = $('#mic');
      if (el) { el.className = 'mic ' + (s === 'on' ? 'on' : s === 'err' || s === 'net' ? 'err' : ''); $('span', el).textContent = s === 'on' ? 'Listening' : s === 'net' ? 'No internet' : s === 'err' ? 'Mic issue' : 'Mic off'; }
    },
  };

  // Android app: the DribbleNative plugin runs Android's own recogniser (offline when the phone has the
  // English model) and restarts it after every utterance. `utt` numbers each utterance like the web
  // result index, so stale words from before a question are ignored the same way.
  const NativeVoice = {
    want: false, running: false, blocked: false, status: 'off', muteUntil: 0, handler: null, epoch: 0, seen: 0, lastError: '', engine: '', subscribed: false,
    get supported() { return true; },
    async subscribe() {
      if (this.subscribed) return;
      this.subscribed = true;
      await NP.dn.addListener('speech', (e) => this.onSpeech(e));
      await NP.dn.addListener('speechState', (e) => this.onState(e));
    },
    start() {
      if (this.blocked) return false;
      this.want = true;
      this.subscribe()
        .then(() => NP.dn.startListening({ preferOnDevice: device.onDevice !== false, muteBeep: !!device.muteBeep }))
        .then((r) => { if (!this.want) return; this.engine = (r && r.engine) || ''; })
        .catch((err) => { this.lastError = (err && err.code) || 'error'; this.block(err && err.code === 'permission' ? 'not-allowed' : 'unsupported'); });
      return true;
    },
    onSpeech(e) {
      const t = now(), idx = e.utt | 0;
      const alts = (e.alts || []).filter(Boolean);
      if (!alts.length) return;
      this.seen = Math.max(this.seen, idx + 1);
      if (t < this.muteUntil) return;
      if (this.handler) this.handler({ text: alts[0], alts, final: !!e.final, t, idx, epoch: 0 });
    },
    onState(e) {
      if (e.engine) this.engine = e.engine;
      if (e.state === 'listening') { this.running = true; this.setStatus('on'); }
      else if (e.state === 'idle') { this.running = false; this.setStatus('off'); }
      else if (e.state === 'error') {
        this.lastError = e.detail;
        if (e.detail === 'permission') this.block('not-allowed');
        else this.setStatus(e.detail === 'network' ? 'net' : 'err');
      }
    },
    block(reason) {
      this.blocked = true; this.want = false; this.setStatus('err');
      nat((n) => n.dn.stopListening());
      if (Runner.active) Runner.onVoiceBlocked(reason);
    },
    stop() { this.want = false; this.running = false; nat((n) => n.dn.stopListening()); this.setStatus('off'); },
    setStatus: WebVoice.setStatus,
  };
  const Voice = NATIVE ? NativeVoice : WebVoice;

  /* =========================================================
     Shapes
     ========================================================= */
  function star(cx, cy, R, r, n = 5) { const p = []; for (let i = 0; i < n * 2; i++) { const a = (Math.PI * i) / n - Math.PI / 2, rr = i % 2 ? r : R; p.push(`${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`); } return p.join(' '); }
  function hexPts() { const p = []; for (let i = 0; i < 6; i++) { const a = (Math.PI / 3) * i; p.push(`${(50 + 46 * Math.cos(a)).toFixed(1)},${(50 + 46 * Math.sin(a)).toFixed(1)}`); } return p.join(' '); }
  function shapeSVG(shape, color) {
    const f = color === 'text' ? 'var(--text)' : color === 'muted' ? 'var(--muted)' : `var(--s-${color})`;
    const arrow = 'M50 4 L92 46 H66 V96 H34 V46 H8 Z';
    const body = {
      circle: `<circle cx="50" cy="50" r="45" fill="${f}"/>`,
      square: `<rect x="7" y="7" width="86" height="86" rx="6" fill="${f}"/>`,
      triangle: `<polygon points="50,5 96,93 4,93" fill="${f}"/>`,
      diamond: `<polygon points="50,2 98,50 50,98 2,50" fill="${f}"/>`,
      star: `<polygon points="${star(50, 53, 48, 20)}" fill="${f}"/>`,
      plus: `<path d="M35 5h30v30h30v30H65v30H35V65H5V35h30z" fill="${f}"/>`,
      ring: `<circle cx="50" cy="50" r="37" fill="none" stroke="${f}" stroke-width="17"/>`,
      hexagon: `<polygon points="${hexPts()}" fill="${f}"/>`,
      arrowU: `<path d="${arrow}" fill="${f}"/>`,
      arrowR: `<path d="${arrow}" fill="${f}" transform="rotate(90 50 50)"/>`,
      arrowD: `<path d="${arrow}" fill="${f}" transform="rotate(180 50 50)"/>`,
      arrowL: `<path d="${arrow}" fill="${f}" transform="rotate(270 50 50)"/>`,
    }[shape] || '';
    return `<svg viewBox="0 0 100 100" aria-hidden="true">${body}</svg>`;
  }
  const DIR_ARROW = { up: 'arrowU', right: 'arrowR', down: 'arrowD', left: 'arrowL' };
  function polySVG(cells, angle, mirrored) {
    const s = 20, w = Math.max(...cells.map((c) => c[0])) + 1, h = Math.max(...cells.map((c) => c[1])) + 1;
    const cx = (w * s) / 2, cy = (h * s) / 2;
    const rects = cells.map(([x, y]) => `<rect x="${x * s + 1}" y="${y * s + 1}" width="${s - 2}" height="${s - 2}" rx="2" fill="var(--text)"/>`).join('');
    return `<svg viewBox="-70 -70 140 140" aria-hidden="true" style="width:min(40vmin,42vw);height:min(40vmin,42vw)"><g transform="rotate(${angle}) scale(${mirrored ? -1 : 1},1) translate(${-cx},${-cy})">${rects}</g></svg>`;
  }

  /* =========================================================
     Exercises (runtime: presentation + answer handling)
     ========================================================= */
  const COLORS_ALL = ['red', 'blue', 'green', 'yellow', 'purple', 'orange'];
  const P = { number: D.parseNumber, digits: D.parseDigits, color: D.parseColor, dir: D.parseDir, same: D.parseSame, verdict: D.parseVerdict };
  const enabledMoves = () => { const ids = new Set(state.profile.moves); const m = D.SPORTS[SPORT].moves.filter((x) => ids.has(x.id)); return m.length >= 2 ? m : D.SPORTS[SPORT].moves.slice(0, 4); };

  const EXR = {
    calib: {
      make() {
        return {
          input: 'go', limit: 2600, fixedLimit: true, isGo: true, calib: true,
          async present(api) {
            api.stage(`<div class="stack"><div class="hint">Get ready</div><div class="mid">${inputMode() === 'voice' ? 'Say “go” when the circle appears' : 'Tap when the circle appears'}</div></div>`);
            await api.sleep(1000 + Math.random() * 1800);
            api.stage(`<div class="cue">${shapeSVG('circle', 'yellow')}</div>`); Sound.cue();
          },
          check: (v) => v === true, answerText: 'go',
        };
      },
    },
    math: {
      make(L) {
        const g = D.genMath(L);
        return {
          input: 'number', parse: P.number, limit: g.limit, answer: g.answer, answerText: String(g.answer),
          async present(api) { api.stage(`<div class="stack"><div class="big">${esc(g.text)}</div></div>`); },
          check: (v) => v === g.answer,
        };
      },
    },
    react: {
      setup(seg, L) { seg.moveSet = D.chooseMoveSet(L, enabledMoves()); },
      legend(seg) { return seg.moveSet ? `<div class="legend">${seg.moveSet.map((m) => `<span>${shapeSVG(m.cue.shape, m.cue.color)}${esc(m.name)}</span>`).join('')}</div>` : ''; },
      make(L, seg) {
        const g = D.genReact(L, seg.moveSet);
        return {
          input: 'verdict', parse: P.verdict, limit: g.limit, answerText: g.move.name, motor: true,
          async present(api) {
            api.stage(`<div class="stack"><div class="cue">${shapeSVG(g.move.cue.shape, g.move.cue.color)}</div>${g.showLabel ? `<div class="mid">${esc(g.move.name)}</div>` : ''}</div>`);
            Sound.cue();
          },
          check: (v) => v === true,
        };
      },
    },
    gonogo: {
      setup(seg, L) { seg.gngL = L; },
      make(L, seg) {
        const g = D.genGoNoGo(L, seg.gngL);
        return {
          input: 'go', limit: g.window, isGo: g.isGo, answerText: g.isGo ? 'GO' : 'stay still',
          async present(api) { api.stage(`<div class="cue">${shapeSVG(g.stim.shape, g.stim.color)}</div>`); },
          check: (v) => (g.isGo ? v === true : false),
          onTimeout: () => !g.isGo,
        };
      },
      legend(seg) {
        const g = D.genGoNoGo(seg.gngL, seg.gngL);
        return `<div class="legend"><span>${shapeSVG(g.go.shape, g.go.color)}GO</span>${g.lures.map((x) => `<span>${shapeSVG(x.shape, x.color)}freeze</span>`).join('')}</div>`;
      },
    },
    periph: {
      make(L) {
        const g = D.genPeriph(L);
        const pos = (d, e) => ({ up: [50, 50 - e * 50], down: [50, 50 + e * 50], left: [50 - e * 50, 50], right: [50 + e * 50, 50] }[d]);
        return {
          input: 'dir', parse: P.dir, limit: g.limit, answerText: g.answer.toUpperCase(), choices: ['up', 'left', 'right', 'down'],
          async present(api) {
            api.stage('<div class="fix">+</div>');
            await api.sleep(500 + Math.random() * 600);
            const dots = [[g.target, 'var(--accent)'], ...g.others.map((o) => [o, 'var(--muted)'])]
              .map(([d, c]) => { const [x, y] = pos(d, g.ecc); return `<div class="pdot" style="left:${x}%;top:${y}%;background:${c}"></div>`; }).join('');
            api.stage(`<div class="fix">+</div>${dots}`);
            await api.sleep(g.flashMs);
            api.stage('<div class="fix">+</div><div class="hint" style="position:absolute;bottom:4%;left:0;right:0">Where was amber?</div>');
          },
          check: (v) => v === g.answer,
        };
      },
    },
    stroop: {
      make(L) {
        const g = D.genStroop(L);
        return {
          input: 'color', parse: P.color, limit: g.limit, answerText: g.answer.toUpperCase(), choices: g.colors,
          async present(api) {
            const hint = g.boxed && L < 8 ? '<div class="hint">say the word</div>' : '<div class="hint">&nbsp;</div>';
            api.stage(`<div class="stack">${hint}<div class="stroop-word${g.boxed ? ' boxed' : ''}" style="color:var(--s-${g.ink})">${g.word}</div></div>`);
          },
          check: (v) => v === g.answer,
        };
      },
    },
    memory: {
      make(L) {
        const g = D.genMemory(L);
        return {
          input: 'digits', parse: P.digits, limit: g.limit, expectLen: g.seq.length, answerText: g.answer.join(' '),
          async present(api) {
            if (g.backward) { api.stage('<div class="stack"><div class="mid" style="color:var(--accent)">Backward ←</div></div>'); await api.sleep(1100); }
            for (const d of g.seq) { api.stage(`<div class="big">${d}</div>`); await api.sleep(g.showMs); api.stage(''); await api.sleep(g.gapMs); }
            api.stage(`<div class="stack"><div class="hint">Say ${g.seq.length} digits</div><div class="mid"${g.backward ? ' style="color:var(--accent)"' : ''}>${g.backward ? 'Backward ←' : 'In order →'}</div></div>`);
          },
          check: (v) => Array.isArray(v) && v.length === g.answer.length && v.every((x, i) => x === g.answer[i]),
          label: (v) => (Array.isArray(v) ? v.join(' ') : ''),
        };
      },
    },
    spatial: {
      make(L) {
        const g = D.genSpatial(L);
        if (g.kind === 'turns') {
          const TXT = { R: ['Turn right', '↻'], L: ['Turn left', '↺'], A: ['Turn around', '⟲'] };
          return {
            input: 'dir', parse: P.dir, limit: g.limit, answerText: g.answer.toUpperCase(), choices: ['up', 'left', 'right', 'down'],
            async present(api) {
              api.stage(`<div class="stack"><div class="hint">Facing</div><div class="cue" style="width:min(30vmin,40vw)">${shapeSVG(DIR_ARROW[g.start], 'text')}</div></div>`);
              await api.sleep(1400);
              for (const c of g.cmds) { api.stage(`<div class="stack"><div class="big" style="font-size:clamp(3rem,14vmin,9rem)">${TXT[c][1]}</div><div class="mid">${TXT[c][0]}</div></div>`); await api.sleep(g.stepMs); api.stage(''); await api.sleep(140); }
              api.stage('<div class="stack"><div class="big">?</div><div class="hint">Which way now?</div></div>');
            },
            check: (v) => v === g.answer,
          };
        }
        return {
          input: 'same', parse: P.same, limit: g.limit, answerText: g.answer.toUpperCase(), choices: ['same', 'mirror'],
          async present(api) {
            api.stage(`<div class="stack"><div class="row" style="justify-content:center;gap:4vmin;flex-wrap:nowrap">${polySVG(g.cells, g.baseAngle, false)}${polySVG(g.cells, g.baseAngle + g.angle, g.isMirror)}</div><div class="hint">Same or mirror?</div></div>`);
          },
          check: (v) => v === g.answer,
        };
      },
    },
    track: {
      make(L) {
        const g = D.genTrack(L);
        let labels = null, canvas = null, balls = null, selected = new Set(), raf = 0;
        const t = {
          input: 'set', limit: g.limit, expectLen: g.k, answerText: '',
          parse: (text) => D.parseSet(text, g.n),
          async present(api) {
            api.stage('<canvas class="track"></canvas>');
            canvas = $('canvas.track', api.stageEl);
            const dpr = window.devicePixelRatio || 1;
            const W = canvas.clientWidth, H = canvas.clientHeight;
            canvas.width = W * dpr; canvas.height = H * dpr;
            const cx = canvas.getContext('2d'); cx.scale(dpr, dpr);
            const css = getComputedStyle(document.documentElement);
            const colText = css.getPropertyValue('--text').trim() || '#fff', colAcc = css.getPropertyValue('--accent').trim() || '#fa0', colBg = css.getPropertyValue('--stage').trim() || '#000', colSel = css.getPropertyValue('--s-blue').trim() || '#48f';
            const r = Math.max(16, Math.min(W, H) * 0.055);
            const spd = g.speed * Math.min(W, H);
            balls = [];
            for (let i = 0; i < g.n; i++) {
              let x, y, tries = 0;
              do { x = r + Math.random() * (W - 2 * r); y = r + Math.random() * (H - 2 * r); tries++; } while (tries < 200 && balls.some((b) => Math.hypot(b.x - x, b.y - y) < r * 2.6));
              const a = Math.random() * Math.PI * 2;
              balls.push({ x, y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd });
            }
            const draw = (mode, blinkOn) => {
              cx.clearRect(0, 0, W, H);
              balls.forEach((b, i) => {
                const isT = g.targets.includes(i);
                cx.beginPath(); cx.arc(b.x, b.y, r, 0, Math.PI * 2);
                cx.fillStyle = mode === 'cue' && isT && blinkOn ? colAcc : mode === 'answer' && selected.has(labels[i]) ? colSel : colText;
                cx.fill();
                if (mode === 'answer') {
                  cx.fillStyle = selected.has(labels[i]) ? '#fff' : colBg; cx.font = `800 ${Math.round(r * 1.25)}px "Barlow Condensed", sans-serif`;
                  cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(String(labels[i]), b.x, b.y + r * 0.06);
                }
              });
            };
            t.redraw = () => draw('answer');
            // cue phase
            const cueEnd = now() + g.cueMs;
            while (now() < cueEnd) { draw('cue', Math.floor(now() / 250) % 2 === 0); await api.sleep(50); }
            // tracking phase
            let last = now(), moved = 0;
            await new Promise((resolve, reject) => {
              const step = () => {
                if (api.aborted()) { reject(api.abortReason()); return; }
                const tNow = now(); let dt = (tNow - last) / 1000; last = tNow;
                if (api.paused()) dt = 0;
                dt = Math.min(dt, 0.05); moved += dt * 1000;
                for (const b of balls) {
                  b.x += b.vx * dt; b.y += b.vy * dt;
                  if (b.x < r) { b.x = r; b.vx = Math.abs(b.vx); } if (b.x > W - r) { b.x = W - r; b.vx = -Math.abs(b.vx); }
                  if (b.y < r) { b.y = r; b.vy = Math.abs(b.vy); } if (b.y > H - r) { b.y = H - r; b.vy = -Math.abs(b.vy); }
                  if (Math.random() < 0.01) { const a = Math.atan2(b.vy, b.vx) + (Math.random() - 0.5) * 1.2; b.vx = Math.cos(a) * spd; b.vy = Math.sin(a) * spd; }
                }
                for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) {
                  const a = balls[i], b = balls[j], dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
                  if (dist < 2 * r && dist > 0) { const nx = dx / dist, ny = dy / dist, ov = (2 * r - dist) / 2; a.x -= nx * ov; a.y -= ny * ov; b.x += nx * ov; b.y += ny * ov; [a.vx, b.vx] = [b.vx, a.vx]; [a.vy, b.vy] = [b.vy, a.vy]; }
                }
                draw('track');
                if (moved >= g.trackMs) { resolve(); return; }
                raf = requestAnimationFrame(step);
              };
              raf = requestAnimationFrame(step);
            });
            const order = balls.map((b, i) => ({ i, x: b.x, y: b.y })).sort((a, b) => a.x - b.x || a.y - b.y);
            labels = []; order.forEach((o, k) => { labels[o.i] = k + 1; });
            t.targetLabels = g.targets.map((i) => labels[i]);
            t.answerText = t.targetLabels.slice().sort((a, b) => a - b).join(' ');
            draw('answer');
            canvas.addEventListener('pointerdown', (e) => {
              if (inputMode() !== 'tap' || !Runner.pending) return;
              const rect = canvas.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
              const hit = balls.findIndex((b) => Math.hypot(b.x - px, b.y - py) < r * 1.3);
              if (hit < 0) return;
              const lab = labels[hit];
              if (selected.has(lab)) selected.delete(lab); else selected.add(lab);
              draw('answer');
              if (selected.size >= g.k) Runner.tapAnswer([...selected]);
            });
          },
          check: (v) => Array.isArray(v) && v.length >= g.k && t.targetLabels.every((x) => v.slice(0, g.k).includes(x)),
          label: (v) => (Array.isArray(v) ? v.join(' ') : ''),
          cleanup: () => cancelAnimationFrame(raf),
        };
        return t;
      },
    },
    eyesup: {
      dark: true,
      make(L) {
        const g = D.genEyesUp(L, enabledMoves());
        const speakIt = async (api) => {
          const spoke = await Speaker.speak(g.kind === 'math' ? g.say : g.say);
          api.stage(spoke ? '<div class="hint" style="opacity:.35">listening</div>' : `<div class="stack"><div class="mid" style="color:var(--muted)">${esc(g.text)}</div></div>`);
        };
        if (g.kind === 'math') {
          return {
            input: 'number', parse: P.number, limit: g.limit, answerText: String(g.answer), answer: g.answer,
            present: speakIt, repeat: speakIt, check: (v) => v === g.answer,
          };
        }
        return { input: 'verdict', parse: P.verdict, limit: g.limit, answerText: g.text, motor: true, present: speakIt, repeat: speakIt, check: (v) => v === true };
      },
    },
  };

  /* =========================================================
     Runner
     ========================================================= */
  const STOP = { stop: true }, SKIPSEG = { skipseg: true };
  const INSTANT = new Set(['color', 'dir', 'same', 'verdict', 'go']);

  const Runner = {
    active: false, paused: false, stopped: false, skipSeg: false, pending: null, plan: null, session: null,
    segIdx: 0, segElapsed: 0, segTotal: 0, inSeg: false, level: 2, wakeLock: null, tickT: 0, typed: '',

    overhead() {
      if (inputMode() === 'voice') return D.clamp((device.baseline.voice ?? 1100) - 350, 300, 1600);
      if (inputMode() === 'tap') return D.clamp((device.baseline.tap ?? 450) - 300, 0, 600);
      return 900;
    },
    baseline() { return inputMode() === 'self' ? null : device.baseline[inputMode()] ?? null; },

    async start(plan) {
      if (this.active) return;
      Sound.unlock();
      if (!NATIVE && Speaker.ok && device.tts) { try { speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch (e) { /* warm-up */ } }
      Object.assign(this, { active: true, paused: false, stopped: false, skipSeg: false, pending: null, plan, segIdx: 0 });
      this.inputOverride = plan.kind !== 'workout' && device.input === 'self' ? 'tap' : null;
      Voice.blocked = false;
      this.session = { id: uid(), v: 1, ts: Date.now(), end: Date.now(), prog: plan.name, input: inputMode(), base: this.baseline(), src: IN_CLAUDE ? 'claude' : NATIVE ? 'android' : 'phone', sport: SPORT, kind: plan.kind || 'workout', segs: [] };
      this.mount();
      if (NATIVE) {
        nat((n) => n.dn.keepAwake({ on: true }));
        if (device.btMic && inputMode() === 'voice') {
          const bt = await nat((n) => n.dn.setBluetoothMic({ on: true }));
          this.btOn = true;
          if (!bt || !bt.active) this.heard('No Bluetooth headset found · using the phone mic');
        }
      } else {
        try { if (navigator.wakeLock) this.wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* not granted */ }
      }
      if (inputMode() === 'voice') {
        if (!Voice.start()) this.onVoiceBlocked(HAS_VOICE ? 'blocked' : 'unsupported');
        Voice.handler = (r) => this.onSpeech(r);
      }
      this.tickT = now();
      this.ticker = setInterval(() => this.tick(), 100);
      try {
        for (this.segIdx = 0; this.segIdx < plan.segs.length; this.segIdx++) {
          if (this.stopped) break;
          const seg = plan.segs[this.segIdx];
          try { await (seg.rest ? this.runRest(seg) : this.runSegment(seg)); }
          catch (e) { if (e === SKIPSEG) { this.skipSeg = false; continue; } throw e; }
        }
      } catch (e) { if (e !== STOP) console.error(e); }
      await this.finish();
    },

    tick() {
      const t = now(), dt = (t - this.tickT) / 1000; this.tickT = t;
      if (this.inSeg && !this.paused) this.segElapsed += dt;
      const left = this.segTotal - this.segElapsed;
      const shot = $('#shot'); if (shot) shot.textContent = this.inSeg || this.inRest ? fmtSec(left) : '';
      const bar = $('#prog'); if (bar) bar.style.width = `${Math.min(100, (100 * (this.segIdx + Math.min(1, this.segElapsed / (this.segTotal || 1)))) / this.plan.segs.length)}%`;
      const bpm = $('#bpm'); if (bpm) bpm.textContent = Metro.on ? Math.round(Metro.currentBpm()) : '';
    },

    async sleep(ms) {
      let left = ms;
      while (left > 0) {
        if (this.stopped) throw STOP;
        if (this.skipSeg) throw SKIPSEG;
        const t0 = now();
        await rawSleep(Math.min(left, 40));
        if (!this.paused) left -= now() - t0;
      }
    },
    async waitUnpaused() { while (this.paused) { if (this.stopped) throw STOP; if (this.skipSeg) throw SKIPSEG; await rawSleep(80); } },
    api() {
      const stageEl = $('#stage');
      return {
        stageEl,
        stage: (html) => { stageEl.innerHTML = html; },
        sleep: (ms) => this.sleep(ms),
        aborted: () => this.stopped || this.skipSeg,
        abortReason: () => (this.stopped ? STOP : SKIPSEG),
        paused: () => this.paused,
      };
    },

    mount() {
      let el = $('#run');
      if (!el) { el = document.createElement('div'); el.id = 'run'; document.body.appendChild(el); }
      el.innerHTML = `
        <div class="run-top"><div class="seg-name" id="segName"></div><div class="shot" id="shot"></div></div>
        <div class="run-meta" id="runMeta"></div>
        <div class="progress"><i id="prog"></i></div>
        <div id="stage"></div>
        <div class="run-bottom">
          <div class="status"><div class="heard" id="heard"></div>${inputMode() === 'voice' ? '<div class="mic" id="mic"><i></i><span>Mic</span></div>' : ''}</div>
          <div id="pad"></div>
          <div class="run-ctl"><button class="btn" data-run="pause" id="pauseBtn">Pause</button><button class="btn ghost" data-run="end">End</button></div>
        </div>`;
      el.addEventListener('click', (e) => this.onClick(e));
      Voice.setStatus(Voice.status);
      document.body.style.overflow = 'hidden';
    },
    setHeader(seg, extra) {
      const meta = D.EX_BY_ID[seg.ex];
      $('#segName').innerHTML = `<span>${esc(seg.rest ? 'Rest' : seg.ex === 'calib' ? 'Calibration' : meta.name)}</span>${seg.rest || seg.ex === 'calib' ? '' : `<span class="badge${seg.ball ? ' ball' : ''}">${seg.ball ? 'With ball' : 'No ball'}</span>`}`;
      $('#runMeta').innerHTML = extra || '';
    },
    updateMeta(st) {
      const meta = st ? `<span>Level <b>${this.level.toFixed(1)}</b></span><span>Right <b>${st.ok}/${st.n}</b></span>${st.rts.length ? `<span>Reaction <b>${fmtMs(Math.max(0, D.median(st.rts) - (this.session.base || 0)))}</b></span>` : ''}<span id="bpmWrap">${Metro.on ? 'BPM <b id="bpm"></b>' : ''}</span>` : '';
      $('#runMeta').innerHTML = meta;
    },
    heard(text, cls) { const h = $('#heard'); if (h) { h.textContent = text ? `heard: “${text}”` : ''; h.style.color = cls === 'bad' ? 'var(--bad)' : ''; } },

    async runRest(seg) {
      this.setHeader(seg); this.inRest = true; this.segElapsed = 0; this.segTotal = (seg.min || 1) * 60;
      const next = this.plan.segs.slice(this.segIdx + 1).find((s) => !s.rest);
      $('#stage').innerHTML = `<div class="stack"><div class="hint">Rest · breathe</div><div class="mid">${next ? `Next: ${esc(D.EX_BY_ID[next.ex].name)}` : 'Last block done'}</div></div>`;
      $('#pad').innerHTML = '<button class="btn" data-run="skipseg" style="width:100%">Skip rest</button>';
      Speaker.speak('Rest.');
      this.inSeg = true;
      try { while (this.segElapsed < this.segTotal) await this.sleep(200); }
      finally { this.inSeg = false; this.inRest = false; }
    },

    async intro(seg, L) {
      const ex = EXR[seg.ex], meta = D.EX_BY_ID[seg.ex] || { name: 'Calibration', desc: '' };
      const desc = seg.ex === 'calib' ? (inputMode() === 'voice' ? 'Say “go” the moment the circle appears. Measures your voice delay so reaction times are fair.' : 'Tap the screen the moment the circle appears.') : meta.desc;
      const legend = ex.legend ? ex.legend(seg, L) : '';
      $('#pad').innerHTML = '<button class="btn primary" data-run="go" style="width:100%">Start now</button>';
      $('#stage').classList.remove('flash-good', 'flash-bad'); this.heard('');
      this.skipIntro = false;
      const say = seg.ex === 'calib' ? 'Calibration.' : `Next: ${meta.name.replace(/\s*\(.*\)/, '')}. ${seg.ball ? 'With the ball.' : 'No ball.'}`;
      Speaker.speak(say);
      const total = legend ? 9 : 6;
      for (let s = total; s > 0; s--) {
        $('#stage').innerHTML = `<div class="stack"><div class="hint">${seg.ball ? 'Pick up the ball' : 'Ball down'}${seg.metro ? ' · metronome on' : ''}</div><div class="mid">${esc(meta.name)}</div><div style="max-width:40ch;font-size:clamp(1rem,3.4vmin,1.6rem)">${esc(desc)}</div>${legend}<div class="big" style="color:var(--accent);font-size:clamp(2.5rem,12vmin,7rem)">${s}</div></div>`;
        $('#shot').textContent = '';
        for (let k = 0; k < 10 && !this.skipIntro; k++) await this.sleep(100);
        if (this.skipIntro) break;
      }
    },

    async runSegment(seg) {
      const ex = EXR[seg.ex];
      const placement = this.plan.kind === 'placement';
      this.level = seg.ex === 'calib' ? 1 : placement ? 3 : (state.profile.levels[seg.ex] ?? 2);
      const l0 = this.level, levelHist = [];
      if (ex.setup) ex.setup(seg, this.level);
      this.setHeader(seg);
      await this.intro(seg, this.level);
      const st = { ex: seg.ex, ball: !!seg.ball, metro: !!seg.metro, sec: 0, n: 0, ok: 0, unclear: 0, skipped: 0, timeouts: 0, fa: 0, rts: [], l0: +l0.toFixed(2), l1: +l0.toFixed(2), self: inputMode() === 'self' };
      this.curStats = st;
      if (ex.dark) { $('#run').classList.add('dark-stage'); this.dimSeg = NATIVE && device.darkEyes; this.dim(true); }
      if (seg.metro) Metro.start(state.profile.metroBpm, state.profile.metroRamp);
      this.segElapsed = 0; this.segTotal = seg.trials ? Infinity : (seg.sec || (seg.min || 2) * 60); this.inSeg = true;
      this.updateMeta(st); this.renderPad(null);
      let abortErr = null;
      try {
        let count = 0;
        while (seg.trials ? count < seg.trials : this.segElapsed < this.segTotal) {
          await this.waitUnpaused();
          const motorish = ['react', 'gonogo', 'calib'].includes(seg.ex);
          await this.sleep(motorish ? 700 + Math.random() * 1300 : 450 + Math.random() * 600);
          const trial = ex.make(this.level, seg);
          const res = await this.runTrial(trial, seg);
          if (res.void) continue;
          count++;
          if (res.self) { st.n++; this.updateMeta(st); continue; }
          if (res.skipped) { st.skipped++; continue; }
          st.n++;
          if (res.unclear) st.unclear++;
          if (res.timeout) st.timeouts++;
          if (res.correct) st.ok++;
          if (seg.ex === 'gonogo' && !trial.isGo && !res.timeout) st.fa++;
          if (res.rt != null && res.correct) st.rts.push(Math.round(res.rt));
          if (seg.ex !== 'calib' && (state.profile.adaptive || placement)) {
            this.level = D.adapt(this.level, res.correct, res.rt != null && res.rt < trial.limit * 0.45, placement);
            levelHist.push(this.level);
          }
          this.updateMeta(st);
          await this.feedback(trial, res);
        }
      } catch (e) {
        if (e === STOP || e === SKIPSEG) abortErr = e; else throw e;
      } finally {
        this.inSeg = false; Metro.stop(); $('#run')?.classList.remove('dark-stage'); this.dim(false); this.dimSeg = false;
        st.sec = Math.round(Math.min(this.segElapsed, this.segTotal === Infinity ? this.segElapsed : this.segTotal));
        st.l1 = +this.level.toFixed(2);
      }
      if (st.self && st.n) await this.askSelf(st);
      if (seg.ex === 'calib') {
        if (st.rts.length >= 4) { device.baseline[inputMode()] = Math.round(D.median(st.rts)); device.baselineAt = Date.now(); saveDevice(); this.session.base = this.baseline(); }
      } else if (placement && levelHist.length) {
        const half = levelHist.slice(Math.floor(levelHist.length / 2));
        state.profile.levels[seg.ex] = +D.clamp(half.reduce((a, b) => a + b, 0) / half.length - 0.3, 1, 9.5).toFixed(2);
        st.l1 = state.profile.levels[seg.ex];
        Store.saveProfile();
      } else if (state.profile.adaptive && st.n) {
        state.profile.levels[seg.ex] = st.l1; Store.saveProfile();
      }
      if (st.n && seg.ex !== 'calib') { this.session.segs.push(st); this.session.end = Date.now(); Store.saveSession(clone(this.session)); }
      if (abortErr) throw abortErr;
    },

    async runTrial(trial, seg) {
      const api = this.api();
      this.trialPaused = false;
      api.stageEl.classList.remove('flash-good', 'flash-bad');
      this.renderPad(null);
      try {
        await trial.present(api);
        if (inputMode() === 'self' && !trial.calib) {
          this.renderPad(null);
          await this.sleep(trial.limit + this.overhead());
          if (!trial.motor && trial.input !== 'go') { api.stage(`<div class="stack"><div class="hint">Answer</div><div class="big" style="color:var(--accent)">${esc(trial.answerText)}</div></div>`); await this.sleep(1300); }
          return { self: true };
        }
        this.renderPad(trial);
        const limit = (trial.fixedLimit ? trial.limit : trial.limit + this.overhead()) * (inputMode() === 'tap' && trial.input === 'number' ? 1.15 : 1);
        const res = await this.collect(trial, limit, api);
        if (this.trialPaused) return { void: true };
        return res;
      } finally { trial.cleanup && trial.cleanup(); this.pending = null; }
    },

    collect(trial, limit, api) {
      return new Promise((resolve) => {
        const p = this.pending = { trial, t0: now(), limit, resolve, speechAt: null, unclear: false, lastV: null, lastVt: 0, epoch: Voice.epoch, minIdx: Voice.seen, done: false, api };
        this.typed = ''; this.updateTyped();
        const finish = (r) => { if (p.done) return; p.done = true; clearInterval(iv); this.pending = null; resolve(r); };
        p.finish = finish;
        const iv = setInterval(() => {
          if (this.stopped || this.skipSeg) return finish({ void: true });
          if (this.paused) { this.trialPaused = true; return finish({ void: true }); }
          const t = now(), el = t - p.t0;
          // accept a stable interim answer for multi-word inputs
          if (!INSTANT.has(trial.input) && p.lastV != null && t - p.lastVt > (trial.expectLen && Array.isArray(p.lastV) && p.lastV.length < trial.expectLen ? 1600 : 950)) return this.answer(p, p.lastV);
          if (el > limit) {
            const grace = !INSTANT.has(trial.input) && p.speechAt && t - p.speechAt < 2600;
            if (grace) return;
            if (p.lastV != null) return this.answer(p, p.lastV);
            const ok = trial.onTimeout ? trial.onTimeout() : false;
            return finish({ timeout: true, correct: ok, rt: null, unclear: p.unclear });
          }
        }, 30);
      });
    },
    answer(p, v, tapT) {
      const rt = (tapT ?? p.speechAt ?? now()) - p.t0;
      const correct = !!p.trial.check(v);
      p.finish({ correct, value: v, rt, unclear: p.unclear });
    },

    onSpeech(r) {
      const cmdText = r.alts[0];
      const cmd = D.parseCommand(cmdText);
      const p = this.pending;
      if (cmd) {
        if (cmd === 'pause' && !this.paused) return this.pause();
        if (cmd === 'resume' && this.paused) return this.resume();
        if (cmd === 'stop' && r.final) return this.end();
        if (!p) { if (cmd === 'skip' && !this.inSeg) this.skipIntro = true; return; }
      }
      if (!p || this.paused) return;
      if (r.epoch === p.epoch && r.idx < p.minIdx) return;
      if (r.t < p.t0 + 120) return;
      this.heard(r.text);
      if (cmd === 'repeat') { p.unclear = true; p.speechAt = null; p.lastV = null; if (p.trial.repeat) p.trial.repeat(p.api); else Sound.huh(); return; }
      if (cmd === 'skip') return p.finish({ skipped: true });
      if (cmd) return;
      if (p.speechAt == null) p.speechAt = r.t;
      const tr = p.trial;
      if (tr.input === 'go') return this.answer(p, true);
      let v = null;
      for (const a of r.alts) { v = tr.parse(a); if (v != null) break; }
      if (INSTANT.has(tr.input)) {
        if (v != null) return this.answer(p, v);
        if (r.final) { p.unclear = true; p.speechAt = null; this.heard(r.text + ' ?', 'bad'); Sound.huh(); }
        return;
      }
      if (r.final) {
        if (v != null && !(tr.expectLen && Array.isArray(v) && v.length < tr.expectLen && tr.input === 'set')) return this.answer(p, v);
        if (v != null) { p.lastV = v; p.lastVt = now(); return; }
        p.unclear = true; p.speechAt = null; p.lastV = null; this.heard(r.text + ' ?', 'bad'); Sound.huh();
        return;
      }
      if (v != null) {
        const same = JSON.stringify(v) === JSON.stringify(p.lastV);
        if (!same) { p.lastV = v; p.lastVt = now(); }
        if (tr.answer != null && v === tr.answer && !same) { p.lastVt = now() - 500; }
      }
    },

    tapAnswer(v) {
      const p = this.pending; if (!p) return;
      this.answer(p, v, now());
    },

    async feedback(trial, res) {
      const stage = $('#stage');
      if (trial.calib) { stage.innerHTML = res.rt ? `<div class="big">${fmtMs(res.rt)}</div>` : '<div class="mid">missed</div>'; await this.sleep(500); return; }
      stage.classList.remove('flash-good', 'flash-bad');
      void stage.offsetWidth;
      stage.classList.add(res.correct ? 'flash-good' : 'flash-bad');
      if (res.correct) Sound.good(); else Sound.bad();
      const showAns = !res.correct && !trial.motor && trial.input !== 'go' && trial.answerText;
      if (showAns) {
        const said = res.value != null ? (trial.label ? trial.label(res.value) : String(res.value)) : res.timeout ? 'time' : '';
        stage.innerHTML = `<div class="stack"><div class="hint">${said ? `${esc(said)} ✗` : '✗'}</div><div class="big" style="color:var(--accent)">${esc(trial.answerText)}</div></div>`;
      } else if (trial.input === 'go' && !trial.isGo && !res.correct) {
        stage.innerHTML = '<div class="stack"><div class="mid" style="color:var(--bad)">Freeze on that one</div></div>';
      } else if (res.timeout && trial.motor) {
        stage.innerHTML = `<div class="stack"><div class="mid" style="color:var(--bad)">Too slow</div><div class="hint">${esc(trial.answerText)}</div></div>`;
      }
      await this.sleep(res.correct ? 380 : showAns ? 1300 : 800);
      stage.classList.remove('flash-good', 'flash-bad');
      this.heard('');
    },

    renderPad(trial) {
      const pad = $('#pad'); if (!pad) return;
      if (!trial || inputMode() !== 'tap') { pad.innerHTML = ''; return; }
      const t = trial.input;
      if (t === 'go') pad.innerHTML = '<div class="pad"><button class="ok" data-tap="go">Go</button></div>';
      else if (t === 'verdict') pad.innerHTML = '<div class="pad cols-2"><button class="no" data-tap="no">✗ Miss</button><button class="yes" data-tap="yes">✓ Clean</button></div>';
      else if (t === 'color') pad.innerHTML = `<div class="pad cols-${trial.choices.length > 4 ? 3 : 4}">${trial.choices.map((c) => `<button data-tap="c:${c}" style="background:var(--s-${c});color:#fff;border-color:transparent" aria-label="${c}">${c}</button>`).join('')}</div>`;
      else if (t === 'dir') pad.innerHTML = '<div class="pad cols-4"><button data-tap="d:left">←</button><button data-tap="d:up">↑</button><button data-tap="d:down">↓</button><button data-tap="d:right">→</button></div>';
      else if (t === 'same') pad.innerHTML = '<div class="pad cols-2"><button data-tap="s:same">Same</button><button data-tap="s:mirror">Mirror</button></div>';
      else if (t === 'set') pad.innerHTML = '<div class="hint" style="text-align:center">Tap the balls you tracked</div>';
      else if (t === 'number' || t === 'digits') {
        pad.innerHTML = `<div class="typed" id="typed"></div><div class="pad keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d) => `<button data-tap="k:${d}">${d}</button>`).join('')}<button data-tap="k:back" aria-label="Delete">⌫</button><button class="ok" data-tap="k:ok">OK</button></div>`;
      }
    },
    updateTyped() { const el = $('#typed'); if (el) el.textContent = this.typed || ' '; },

    onClick(e) {
      const b = e.target.closest('[data-run],[data-tap],[data-self]');
      if (!b) { if (inputMode() === 'tap' && this.pending && this.pending.trial.input === 'go' && e.target.closest('#stage')) this.tapAnswer(true); return; }
      if (b.dataset.run) {
        const a = b.dataset.run;
        if (a === 'pause') return this.paused ? this.resume() : this.pause();
        if (a === 'end') return this.end();
        if (a === 'resume') return this.resume();
        if (a === 'skipseg') { this.skipSeg = true; if (this.paused) this.resume(); return; }
        if (a === 'go') { this.skipIntro = true; return; }
        if (a === 'done') return this.close();
        if (a === 'tap-mode') { device.input = 'tap'; this.inputOverride = null; saveDevice(); this.session.input = 'tap'; this.session.base = this.baseline(); $('#voiceBlocked')?.remove(); return this.resume(); }
      }
      if (b.dataset.tap && this.pending) {
        const v = b.dataset.tap, p = this.pending, tapT = now();
        if (v === 'go') return this.answer(p, true, tapT);
        if (v === 'yes' || v === 'no') return this.answer(p, v === 'yes', tapT);
        const [k, val] = v.split(':');
        if (k === 'c' || k === 'd' || k === 's') return this.answer(p, val, tapT);
        if (k === 'k') {
          if (!p.firstTap) p.firstTap = tapT;
          if (val === 'back') this.typed = this.typed.slice(0, -1);
          else if (val === 'ok') { if (!this.typed) return; const out = p.trial.input === 'digits' ? this.typed.split('').map(Number) : parseInt(this.typed, 10); return this.answer(p, out, p.firstTap); }
          else if (this.typed.length < 10) {
            this.typed += val;
            if (p.trial.input === 'digits' && this.typed.length === p.trial.expectLen) { this.updateTyped(); return this.answer(p, this.typed.split('').map(Number), p.firstTap); }
            if (p.trial.input === 'number' && p.trial.answer != null && this.typed.length >= String(p.trial.answer).length) { this.updateTyped(); return this.answer(p, parseInt(this.typed, 10), p.firstTap); }
          }
          this.updateTyped();
        }
      }
      if (b.dataset.self) {
        const st = this.selfStats; if (!st) return;
        if (b.dataset.self === '+') st.ok = Math.min(st.n, st.ok + 1);
        if (b.dataset.self === '-') st.ok = Math.max(0, st.ok - 1);
        if (b.dataset.self === 'all') st.ok = st.n;
        if (b.dataset.self === 'save') { this.selfDone && this.selfDone(); return; }
        const v = $('#selfVal'); if (v) v.textContent = `${st.ok} / ${st.n}`;
      }
    },

    askSelf(st) {
      return new Promise((resolve) => {
        st.ok = Math.round(st.n * 0.8); this.selfStats = st;
        const ov = document.createElement('div'); ov.className = 'overlay';
        ov.innerHTML = `<div class="box"><div class="hint">${esc(D.EX_BY_ID[st.ex].name)}</div><h2 style="font-size:1.8rem">How many did you get right?</h2>
          <div class="stepper"><button data-self="-" aria-label="One fewer">−</button><div class="big" id="selfVal" style="font-size:3rem">${st.ok} / ${st.n}</div><button data-self="+" aria-label="One more">+</button></div>
          <button class="btn" data-self="all">All of them</button><button class="btn primary" data-self="save">Save</button></div>`;
        $('#stage').appendChild(ov);
        Speaker.speak('Log your score.');
        this.selfDone = () => { ov.remove(); this.selfStats = null; this.selfDone = null; resolve(); };
      });
    },

    dim(on) {
      if (!NATIVE) return;
      const want = !!(on && this.dimSeg && !this.paused);
      if (want === !!this.dimmed) return;
      this.dimmed = want;
      nat((n) => n.dn.setBrightness({ value: want ? 0.01 : -1 }));
    },
    pause() {
      if (!this.active || this.paused) return;
      this.paused = true; this.trialPaused = true; Metro.pause(); Speaker.cancel(); this.dim(false);
      $('#pauseBtn') && ($('#pauseBtn').textContent = 'Resume');
      const ov = document.createElement('div'); ov.className = 'overlay'; ov.id = 'pauseOv';
      ov.innerHTML = `<div class="box"><h2 style="font-size:2.4rem">Paused</h2><p class="muted">${inputMode() === 'voice' ? 'Say “resume” or tap.' : ''}</p>
        <button class="btn primary" data-run="resume">Resume</button><button class="btn" data-run="skipseg">Skip this drill</button><button class="btn ghost" data-run="end">End workout</button></div>`;
      $('#stage').appendChild(ov);
    },
    resume() {
      if (!this.paused) return;
      this.paused = false; Metro.resume(); $('#pauseOv')?.remove(); this.dim(true);
      $('#pauseBtn') && ($('#pauseBtn').textContent = 'Pause');
      this.tickT = now();
    },
    end() { if (!this.active) return; this.stopped = true; if (this.selfDone) this.selfDone(); this.paused = false; },
    onVoiceBlocked(reason) {
      if (!this.active) return;
      this.pause();
      const box = $('#pauseOv .box'); if (!box) return;
      const msg = NATIVE ? (reason === 'not-allowed' ? 'Microphone permission is off. Allow it in Android Settings → Apps → Dribble Mind → Permissions, or continue with taps.' : 'Speech recognition is not available on this phone. Install or update the Google app, or continue with taps.') : IN_CLAUDE ? 'The microphone is blocked on this page inside Claude. Use the phone copy of the app for voice answers, or continue with taps here.' : reason === 'unsupported' ? 'This browser has no speech recognition. Use Chrome on Android, or continue with taps.' : 'Microphone access was refused. Allow the microphone for this site in Chrome settings, or continue with taps.';
      const p = document.createElement('div'); p.id = 'voiceBlocked'; p.innerHTML = `<p>${esc(msg)}</p><button class="btn primary" data-run="tap-mode" style="width:100%">Continue with taps</button>`;
      box.insertBefore(p, box.children[1]);
    },

    async finish() {
      clearInterval(this.ticker); Metro.stop(); Speaker.cancel(); Voice.stop(); Voice.handler = null;
      try { this.wakeLock && this.wakeLock.release(); } catch (e) { /* ignore */ }
      this.wakeLock = null;
      if (NATIVE) {
        this.dim(false);
        nat((n) => n.dn.keepAwake({ on: false }));
        if (this.btOn) { this.btOn = false; nat((n) => n.dn.setBluetoothMic({ on: false })); }
      }
      const s = this.session; s.end = Date.now();
      const early = this.stopped;
      if (this.plan.kind === 'placement' && !early) { state.profile.placementDone = true; Store.saveProfile(true); }
      if (s.segs.length) await Store.saveSession(clone(s));
      const totN = s.segs.reduce((a, x) => a + x.n, 0), totOk = s.segs.reduce((a, x) => a + x.ok, 0);
      const stage = $('#stage'); $('#pad').innerHTML = ''; stage.classList.remove('flash-good', 'flash-bad'); $('.run-ctl')?.remove(); this.heard(''); $('#shot').textContent = ''; $('#runMeta').innerHTML = '';
      $('#segName').textContent = this.plan.kind === 'calibrate' ? 'Calibrated' : 'Done';
      const rows = s.segs.map((x) => {
        const m = D.median(x.rts), net = m != null ? Math.max(0, m - (s.base || 0)) : null;
        return `<div><span>${esc(D.EX_BY_ID[x.ex].short)} ${x.ball ? '· ball' : ''}</span><span>${x.ok}/${x.n}${net != null ? ` · ${fmtMs(net)}` : ''} · L${x.l1.toFixed(1)}</span></div>`;
      }).join('');
      const calib = this.plan.kind === 'calibrate' || this.plan.kind === 'placement';
      stage.innerHTML = `<div class="overlay"><div class="box">
        <h2 style="font-size:2.2rem">${this.plan.kind === 'placement' ? (early ? 'Test stopped' : 'Levels set') : this.plan.kind === 'calibrate' ? 'Baseline saved' : 'Workout saved'}</h2>
        ${totN ? `<div class="big" style="color:var(--accent);font-size:4rem">${pct(totOk, totN)}%</div><div class="muted">${totOk} of ${totN} right</div>` : ''}
        ${calib && device.baseline[inputMode()] ? `<div class="muted">Your ${inputMode()} baseline: ${fmtMs(device.baseline[inputMode()])}</div>` : ''}
        ${rows ? `<div class="summary-list">${rows}</div>` : ''}
        <div class="muted small">${state.storeMode === 'cloud' ? 'Synced to your account.' : IN_CLAUDE ? 'Saved on this device.' : 'Saved on this phone. Send it to the Claude version from Settings → Data.'}</div>
        <button class="btn primary" data-run="done">Done</button></div></div>`;
      this.active = false; this.pending = null;
      Speaker.speak(this.plan.kind === 'workout' && totN ? `Workout done. ${pct(totOk, totN)} percent.` : 'Done.');
    },
    close() {
      $('#run')?.remove(); document.body.style.overflow = '';
      if (NATIVE) nat((n) => n.dn.setImmersive({ on: false }));
      else try { document.fullscreenElement && document.exitFullscreen(); } catch (e) { /* ignore */ }
      state.view = state.view === 'settings' ? 'settings' : 'train'; render();
    },
  };

  /* =========================================================
     Plans
     ========================================================= */
  const toPlan = (p) => ({ name: p.name, kind: 'workout', segs: p.segs.map((s) => ({ ...s })) });
  const needsCalib = () => device.input !== 'self' && !device.baseline[device.input];
  function startPlan(plan) {
    if (needsCalib() && plan.kind === 'workout') plan.segs.unshift({ ex: 'calib', trials: 8, ball: false });
    if (NATIVE) nat((n) => n.dn.setImmersive({ on: true }));
    else try { const el = document.documentElement; if (el.requestFullscreen && matchMedia('(pointer: coarse)').matches) el.requestFullscreen().catch(() => {}); } catch (e) { /* optional */ }
    Runner.start(plan);
  }
  const placementPlan = () => ({ name: 'Level test', kind: 'placement', segs: [{ ex: 'calib', trials: 10, ball: false }, ...D.EX_META.map((e) => ({ ex: e.id, sec: 32, ball: false }))] });
  const calibPlan = () => ({ name: 'Calibration', kind: 'calibrate', segs: [{ ex: 'calib', trials: 12, ball: false }] });

  /* =========================================================
     Views
     ========================================================= */
  function applyTheme() {
    const r = document.documentElement;
    r.classList.toggle('force-dark', device.theme === 'dark');
    r.classList.toggle('force-light', device.theme === 'light');
    if (NATIVE) {
      const dark = device.theme === 'dark' || (device.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
      const bg = getComputedStyle(r).getPropertyValue('--bg').trim() || (dark ? '#0f1318' : '#ffffff');
      if (bg + dark !== applyTheme.last) { applyTheme.last = bg + dark; nat((n) => n.dn.setSystemBars({ color: bg, dark })); }
    }
  }
  const inputLabel = { voice: 'Voice', tap: 'Tap', self: 'Self-check' };

  function header() {
    const store = state.loading ? '<span class="chip"><span class="dot"></span>Loading</span>' : state.storeMode === 'cloud' ? '<span class="chip ok"><span class="dot"></span>Synced</span>' : `<span class="chip warn"><span class="dot"></span>${IN_CLAUDE ? 'This device' : 'This phone'}</span>`;
    return `<header class="top"><div class="top-inner"><div class="brand"><h1>Dribble Mind</h1></div><div class="chips">${store}<span class="chip">${inputLabel[device.input]}</span></div></div></header>`;
  }
  function segPills(segs) {
    return segs.map((s) => (s.rest ? `<span class="seg-pill rest">rest ${s.min}′</span>` : `<span class="seg-pill${s.ball ? ' ball' : ''}">${esc(D.EX_BY_ID[s.ex]?.short || s.ex)} ${s.min}′${s.ball ? ' ●' : ''}${s.metro ? ' ♩' : ''}</span>`)).join('');
  }
  function viewTrain() {
    const pr = state.profile;
    const test = !pr.placementDone ? `<div class="hero-test"><div class="label">First time</div><h2>Take the 5-minute level test</h2><p class="muted" style="margin:0">No ball needed. It measures your reaction delay and picks a starting level for each drill.</p><div><button class="btn primary" data-act="placement">Start level test</button></div></div>` : '';
    const progs = D.PRESETS.concat(pr.programs || []);
    const list = progs.map((p) => `<div class="prog"><div style="min-width:0"><h3>${esc(p.name)}</h3>${p.note ? `<div class="note">${esc(p.note)}</div>` : ''}</div>
      <div class="prog-actions">${p.custom ? `<button class="icon-btn" data-act="edit" data-id="${p.id}">Edit</button>` : ''}<button class="btn primary start" data-act="start" data-id="${p.id}">${D.programMinutes(p)} min ▸</button></div>
      <div class="meta">${segPills(p.segs)}</div></div>`).join('');
    const drills = D.EX_META.map((e) => `<button class="drill" data-act="quick" data-id="${e.id}"><b>${esc(e.short)}</b><span class="lv">Level ${(pr.levels[e.id] ?? 2).toFixed(1)}</span></button>`).join('');
    return `${test}
      <section class="block"><div class="section-head"><h2>Workouts</h2><button class="icon-btn" data-act="new">+ New workout</button></div><div class="prog-list">${list}</div>
      <p class="muted small" style="margin:0">● with the ball · ♩ metronome. Blocks are 15–20 minutes to fit inside your practice.</p></section>
      <section class="block"><div class="section-head"><h2>Single drill</h2></div><div class="drill-grid">${drills}</div></section>`;
  }

  /* ----- Stats ----- */
  function segsFor(ex) {
    const out = [];
    for (const s of state.sessions) for (const g of s.segs || []) if (ex === 'all' || g.ex === ex) out.push({ s, g });
    return out;
  }
  function netRts({ s, g }) { return (g.rts || []).map((r) => Math.max(0, r - (s.base || 0))); }
  function chartSVG(points, opts) {
    // points: [{label, v}] in date order
    const W = 600, H = 220, L = 62, R = 16, T = 16, B = 36;
    if (!points.length) return '';
    let lo = opts.min ?? Math.min(...points.map((p) => p.v)), hi = opts.max ?? Math.max(...points.map((p) => p.v));
    if (hi <= lo) { const pad = Math.max(Math.abs(lo) * 0.25, 1); hi = lo + pad; lo = Math.max(opts.floor ?? -Infinity, lo - pad); }
    const nice = (v) => { const m = Math.pow(10, Math.floor(Math.log10(Math.abs(v) || 1))); return m; };
    const step = opts.step || (() => { const raw = (hi - lo) / 4, m = nice(raw); return [1, 2, 2.5, 5, 10].map((k) => k * m).find((k) => k >= raw) || raw; })();
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step; if (hi === lo) hi = lo + step;
    const x = (i) => L + (points.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (points.length - 1));
    const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
    const ticks = []; for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(v);
    const grid = ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 10}" y="${y(v) + 6}" text-anchor="end" font-size="19" fill="var(--muted)">${opts.fmt(v)}</text>`).join('');
    const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
    const area = points.length > 1 ? `<path d="${path}L${x(points.length - 1)},${y(lo)}L${x(0)},${y(lo)}Z" fill="var(--accent)" opacity="0.12"/>` : '';
    const every = Math.max(1, Math.ceil(points.length / 6));
    const xl = points.map((p, i) => (i % every === 0 || i === points.length - 1 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="19" fill="var(--muted)">${esc(p.label)}</text>` : '')).join('');
    const last = points[points.length - 1];
    const dots = points.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.v)}" r="${i === points.length - 1 ? 5 : 2.5}" fill="${i === points.length - 1 ? 'var(--accent)' : 'var(--text)'}"/>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.title)}: latest ${esc(opts.fmt(last.v))}">${grid}${area}<path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round"/>${dots}${xl}</svg>`;
  }
  function daily(ex) {
    const by = new Map();
    for (const it of segsFor(ex)) {
      const k = D.dayKey(it.s.ts);
      if (!by.has(k)) by.set(k, { n: 0, ok: 0, rts: [], lv: [] });
      const d = by.get(k); d.n += it.g.n; d.ok += it.g.ok; d.rts.push(...netRts(it)); d.lv.push(it.g.l1);
    }
    return [...by.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-30).map(([k, d]) => {
      const [, m, dd] = k.split('-'); return { label: `${+dd}.${m}`, acc: d.n ? (100 * d.ok) / d.n : null, rt: D.median(d.rts), lv: d.lv.length ? Math.max(...d.lv) : null };
    });
  }
  function viewStats() {
    const ss = state.sessions;
    if (!ss.length) {
      return `<section class="block"><div class="section-head"><h2>Stats</h2></div><div class="empty">No workouts yet. Finish a drill and your accuracy, reaction time and levels will chart here by day.${!IN_CLAUDE ? '' : '<br><br>Trained on the phone copy? Bring the results in from Settings → Data.'}</div></section>`;
    }
    const mins = Math.round(ss.reduce((a, s) => a + (s.segs || []).reduce((b, g) => b + (g.sec || 0), 0), 0) / 60);
    const weekAgo = Date.now() - 7 * 864e5;
    const wk = Math.round(ss.filter((s) => s.ts >= weekAgo).reduce((a, s) => a + (s.segs || []).reduce((b, g) => b + (g.sec || 0), 0), 0) / 60);
    const days = new Set(ss.map((s) => D.dayKey(s.ts)));
    let streak = 0; const d0 = new Date(); if (!days.has(D.dayKey(d0.getTime()))) d0.setDate(d0.getDate() - 1);
    while (days.has(D.dayKey(d0.getTime()))) { streak++; d0.setDate(d0.getDate() - 1); }
    const ex = state.statsEx;
    const chips = [['all', 'All']].concat(D.EX_META.map((e) => [e.id, e.short])).map(([id, n]) => `<button aria-pressed="${ex === id}" data-act="statsEx" data-id="${id}">${esc(n)}</button>`).join('');
    const dd = daily(ex);
    const accPts = dd.filter((d) => d.acc != null).map((d) => ({ label: d.label, v: d.acc }));
    const rtPts = dd.filter((d) => d.rt != null).map((d) => ({ label: d.label, v: d.rt }));
    const lvPts = ex === 'all' ? [] : dd.filter((d) => d.lv != null).map((d) => ({ label: d.label, v: d.lv }));
    const chart = (title, pts, opts, big) => `<div class="panel chart-box"><div class="ch-head"><span class="label">${title}</span><b>${pts.length ? big(pts[pts.length - 1].v) : '—'}</b></div>${pts.length ? chartSVG(pts, { ...opts, title }) : '<div class="muted small">No data yet</div>'}</div>`;
    const charts = chart('Accuracy by day', accPts, { min: 0, max: 100, step: 25, fmt: (v) => `${Math.round(v)}%` }, (v) => `${Math.round(v)}%`)
      + chart('Reaction time (above baseline)', rtPts, { floor: 0, fmt: (v) => `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}s` }, (v) => fmtMs(v))
      + (lvPts.length ? chart('Level', lvPts, { min: 1, max: 10, step: 3, fmt: (v) => v.toFixed(0) }, (v) => v.toFixed(1)) : '');

    // records + dual-task cost per exercise
    const rec = D.EX_META.map((e) => {
      const items = segsFor(e.id); if (!items.length) return null;
      const bestLv = Math.max(...items.map((i) => i.g.l1));
      const accs = items.filter((i) => i.g.n >= 8).map((i) => i.g.ok / i.g.n);
      const meds = items.filter((i) => (i.g.rts || []).length >= 6).map((i) => D.median(netRts(i)));
      const split = (ball) => { const xs = items.filter((i) => !!i.g.ball === ball); const n = xs.reduce((a, i) => a + i.g.n, 0), ok = xs.reduce((a, i) => a + i.g.ok, 0); return { acc: n ? (100 * ok) / n : null, rt: D.median(xs.flatMap(netRts)) }; };
      return { e, bestLv, bestAcc: accs.length ? Math.max(...accs) * 100 : null, bestRt: meds.length ? Math.min(...meds) : null, nb: split(false), wb: split(true) };
    }).filter(Boolean);
    const recRows = rec.map((r) => `<tr><td>${esc(r.e.short)}</td><td class="r">${r.bestLv.toFixed(1)}</td><td class="r">${r.bestAcc != null ? Math.round(r.bestAcc) + '%' : '—'}</td><td class="r">${fmtMs(r.bestRt)}</td></tr>`).join('');
    const cost = (a, b, lowerBetter) => { if (a == null || b == null) return '<td class="r">—</td>'; const d = b - a; const worse = lowerBetter ? d > 0 : d < 0; return `<td class="r ${Math.abs(d) < 1e-6 ? '' : worse ? 'cost-up' : 'cost-down'}">${d > 0 ? '+' : ''}${lowerBetter ? (d / 1000).toFixed(2) + ' s' : Math.round(d) + '%'}</td>`; };
    const dualRows = rec.filter((r) => r.nb.acc != null && r.wb.acc != null).map((r) => `<tr><td>${esc(r.e.short)}</td><td class="r">${Math.round(r.nb.acc)}%</td><td class="r">${Math.round(r.wb.acc)}%</td>${cost(r.nb.acc, r.wb.acc, false)}<td class="r">${fmtMs(r.nb.rt)}</td><td class="r">${fmtMs(r.wb.rt)}</td>${cost(r.nb.rt, r.wb.rt, true)}</tr>`).join('');
    const recent = ss.slice(-12).reverse().map((s) => {
      const n = (s.segs || []).reduce((a, g) => a + g.n, 0), ok = (s.segs || []).reduce((a, g) => a + g.ok, 0), m = Math.round((s.segs || []).reduce((a, g) => a + (g.sec || 0), 0) / 60);
      const d = new Date(s.ts);
      return `<tr><td>${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</td><td>${esc(s.prog)}</td><td class="r">${m}′</td><td class="r">${n ? pct(ok, n) + '%' : '—'}</td><td>${s.src === 'phone' ? 'phone' : 'claude'}</td></tr>`;
    }).join('');
    return `<section class="block"><div class="section-head"><h2>Stats</h2><span class="muted small">${ss.length} sessions</span></div>
      <div class="kpis"><div class="kpi"><span class="label">Sessions</span><span class="v">${ss.length}</span></div><div class="kpi"><span class="label">Minutes</span><span class="v">${mins}</span></div><div class="kpi"><span class="label">This week</span><span class="v">${wk}′</span></div><div class="kpi"><span class="label">Day streak</span><span class="v">${streak}</span></div></div></section>
      <section class="block"><div class="ex-chips" role="group" aria-label="Drill">${chips}</div>${charts}</section>
      <section class="block"><div class="section-head"><h2>Personal records</h2></div><div class="panel tbl-wrap"><table><thead><tr><th>Drill</th><th class="r">Top level</th><th class="r">Best accuracy</th><th class="r">Fastest median</th></tr></thead><tbody>${recRows}</tbody></table></div></section>
      <section class="block"><div class="section-head"><h2>What the ball costs</h2></div>
      ${dualRows ? `<div class="panel tbl-wrap"><table><thead><tr><th>Drill</th><th class="r">No ball</th><th class="r">Ball</th><th class="r">Δ</th><th class="r">RT no ball</th><th class="r">RT ball</th><th class="r">Δ</th></tr></thead><tbody>${dualRows}</tbody></table></div><p class="muted small" style="margin:0">Red Δ means dribbling makes you slower or less accurate on that drill. The gap should shrink as the handle becomes automatic.</p>` : '<div class="empty">Run the same drill once without and once with the ball (the Dual-Task Test workout does this) to see the cost here.</div>'}</section>
      <section class="block"><div class="section-head"><h2>Recent</h2></div><div class="panel tbl-wrap"><table><thead><tr><th>When</th><th>Workout</th><th class="r">Time</th><th class="r">Right</th><th>Source</th></tr></thead><tbody>${recent}</tbody></table></div></section>`;
  }

  /* ----- Settings ----- */
  function viewSettings() {
    const pr = state.profile;
    const seg = (name, opts, cur) => `<div class="seg-ctl" role="group">${opts.map(([v, l]) => `<button aria-pressed="${cur === v}" data-act="set" data-k="${name}" data-v="${v}">${l}</button>`).join('')}</div>`;
    const voiceNote = NATIVE ? 'Answers and commands (“pause”, “repeat”, “skip”, “stop”) are spoken in English.' : !SR ? 'This browser has no speech recognition. Voice answers need Chrome on Android.' : IN_CLAUDE ? 'Inside Claude the microphone is blocked, so voice answers only work in the phone copy of this app. Tap and self-check work here.' : 'Answers and commands (“pause”, “repeat”, “skip”, “stop”) are spoken in English.';
    const voices = Speaker.voices.map((v) => `<option value="${esc(v.voiceURI)}"${Speaker.voice() === v ? ' selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`).join('');
    const levels = D.EX_META.map((e) => `<div class="field"><div class="row" style="justify-content:space-between"><span>${esc(e.name)}</span><b class="num" id="lv-${e.id}">${(pr.levels[e.id] ?? 2).toFixed(1)}</b></div><input type="range" min="1" max="10" step="0.5" value="${pr.levels[e.id] ?? 2}" data-level="${e.id}" id="lvr-${e.id}" aria-label="${esc(e.name)} level"></div>`).join('');
    const sp = D.SPORTS[SPORT], on = new Set(pr.moves);
    const moves = Object.entries(sp.groups).map(([g, gname]) => `<div class="field"><span class="label">${gname}</span><div class="row">${sp.moves.filter((m) => m.g === g).map((m) => `<label class="chip" style="cursor:pointer;padding:6px 10px"><input type="checkbox" data-move="${m.id}" ${on.has(m.id) ? 'checked' : ''} style="accent-color:var(--accent)"> ${esc(m.name)}</label>`).join('')}</div></div>`).join('');
    const base = device.baseline;
    return `
      <section class="block"><div class="section-head"><h2>Answers</h2></div><div class="panel">
        ${seg('input', [['voice', 'Voice'], ['tap', 'Tap'], ['self', 'Self-check']], device.input)}
        <p class="muted small" style="margin:0">${esc(device.input === 'self' ? 'The app shows the answer after each task; you log how many you got right at the end of each drill.' : voiceNote)}</p>
        <div class="row"><button class="btn" data-act="calibrate">Calibrate reaction</button>${device.input === 'voice' && HAS_VOICE ? '<button class="btn ghost" data-act="mictest">Test microphone</button>' : ''}</div>
        <div class="muted small" id="mictest">Baseline · voice ${fmtMs(base.voice)} · tap ${fmtMs(base.tap)}. Reaction times in stats are shown above this baseline.</div>
      </div></section>
      ${NATIVE ? nativeVoiceSection() : ''}
      <section class="block"><div class="section-head"><h2>Look</h2></div><div class="panel">${seg('theme', [['auto', 'Auto'], ['dark', 'Dark'], ['light', 'Light · outdoor']], device.theme)}</div></section>
      <section class="block"><div class="section-head"><h2>Sound</h2></div><div class="panel">
        <label class="switch"><span>Spoken prompts</span><input type="checkbox" data-dev="tts" ${device.tts ? 'checked' : ''}></label>
        <label class="switch"><span>Beeps for right / wrong</span><input type="checkbox" data-dev="sounds" ${device.sounds ? 'checked' : ''}></label>
        ${voices ? `<div class="field"><span class="label">Voice</span><select data-dev="voiceURI" id="voiceSel">${NATIVE ? `<option value=""${device.voiceURI ? '' : ' selected'}>Phone default</option>` : ''}${voices}</select></div>` : ''}
        ${NATIVE && Speaker.langOk === false ? '<p class="muted small" style="margin:0">English voice data is missing. Install it in the text-to-speech settings.</p>' : ''}
        ${NATIVE ? '<div class="row"><button class="btn ghost" data-act="sys" data-id="tts">Text-to-speech settings</button></div>' : ''}
        <div class="field"><div class="row" style="justify-content:space-between"><span>Speech speed</span><b class="num" id="rateV">${device.ttsRate.toFixed(2)}×</b></div><input type="range" min="0.8" max="1.5" step="0.05" value="${device.ttsRate}" data-dev="ttsRate" id="rateR" aria-label="Speech speed"></div>
        <div class="field"><div class="row" style="justify-content:space-between"><span>Metronome start</span><b class="num" id="bpmV">${pr.metroBpm} bpm</b></div><input type="range" min="60" max="160" step="2" value="${pr.metroBpm}" data-prof="metroBpm" id="bpmR" aria-label="Metronome start tempo"></div>
        <div class="field"><div class="row" style="justify-content:space-between"><span>Metronome speed-up</span><b class="num" id="rampV">+${pr.metroRamp} bpm / min</b></div><input type="range" min="0" max="12" step="1" value="${pr.metroRamp}" data-prof="metroRamp" id="rampR" aria-label="Metronome speed-up per minute"></div>
        <div class="row"><button class="btn ghost" data-act="metrotest">${Metro.on ? 'Stop metronome' : 'Try metronome'}</button></div>
      </div></section>
      ${NATIVE ? nativeReminderSection() : ''}
      <section class="block"><div class="section-head"><h2>Difficulty</h2></div><div class="panel">
        <label class="switch"><span>Adapt level automatically<br><span class="muted small">Up when you're right and quick, down when you miss.</span></span><input type="checkbox" data-prof="adaptive" ${pr.adaptive ? 'checked' : ''}></label>
        ${levels}
        <div class="row"><button class="btn" data-act="placement">Retake level test</button></div>
      </div></section>
      <section class="block"><div class="section-head"><h2>Dribble moves</h2><span class="muted small">${sp.name}</span></div><div class="panel">${moves}<p class="muted small" style="margin:0">Choice Reaction and Eyes Up call only the moves you tick (at least 2).</p></div></section>
      <section class="block"><div class="section-head"><h2>Data</h2></div><div class="panel">
        <p style="margin:0">${state.storeMode === 'cloud' ? 'Stored in your Claude account, so it shows on every device where you open this link.' : IN_CLAUDE ? 'Stored on this device only.' : NATIVE ? 'Stored on this phone. To see your stats on other devices, send the file to yourself (Telegram, Drive, email) and import it in the Claude version.' : 'Stored on this phone. To see it on other devices, export it here and import it in the Claude version.'}</p>
        <div class="row">${NATIVE ? '<button class="btn primary" data-act="export">Send results</button>' : !IN_CLAUDE || Store.dl ? '<button class="btn" data-act="export">Export file</button>' : ''}<button class="btn" data-act="copy">Copy data</button><button class="btn" data-act="import">Import</button></div>
        <textarea id="copyArea" hidden readonly aria-label="Data to copy"></textarea>
        ${state.confirmWipe ? '<div class="row"><span>Delete every workout and level?</span><button class="btn danger" data-act="wipe2">Delete all</button><button class="btn ghost" data-act="wipe0">Keep</button></div>' : '<div><button class="btn danger" data-act="wipe">Delete all data</button></div>'}
      </div></section>
      ${NATIVE ? `<section class="block"><div class="section-head"><h2>About</h2></div><div class="panel"><p class="muted small" style="margin:0">Dribble Mind ${esc(state.appVersion || '')}</p></div></section>` : ''}`;
  }

  /* ----- Android-only settings ----- */
  const WEEKDAYS = [[2, 'Mon'], [3, 'Tue'], [4, 'Wed'], [5, 'Thu'], [6, 'Fri'], [7, 'Sat'], [1, 'Sun']];
  function nativeVoiceSection() {
    const ri = state.recInfo;
    let engineLine = 'Checking speech recognition…';
    if (ri) {
      if (!ri.available) engineLine = 'No speech recognition service found. Install or update the Google app.';
      else if (ri.onDevice && ri.offlineInstalled) engineLine = 'Recognition runs on this phone. Works without internet.';
      else if (ri.onDevice && ri.offlinePending) engineLine = 'Offline English is downloading.';
      else if (ri.onDevice && ri.offlineSupported) engineLine = 'Offline English is available but not installed yet.';
      else engineLine = 'Uses Google speech recognition. Without internet it works only if offline English is installed in the Google voice settings.';
    }
    const canDownload = ri && ri.onDevice && ri.offlineSupported && !ri.offlineInstalled && !ri.offlinePending;
    return `<section class="block"><div class="section-head"><h2>Voice on this phone</h2></div><div class="panel">
      <p style="margin:0">${esc(engineLine)}</p>
      <div class="row">${canDownload ? '<button class="btn primary" data-act="dlmodel">Download offline English</button>' : ''}<button class="btn ghost" data-act="sys" data-id="voice">Voice input settings</button></div>
      <label class="switch"><span>Hide the mic start sound<br><span class="muted small">Mutes the phone for a split second each time listening restarts. May drop one metronome click.</span></span><input type="checkbox" data-dev="muteBeep" ${device.muteBeep ? 'checked' : ''}></label>
      <label class="switch"><span>Prefer on-device recognition<br><span class="muted small">Faster and offline. Turn off if answers are often misheard.</span></span><input type="checkbox" data-dev="onDevice" ${device.onDevice !== false ? 'checked' : ''}></label>
      <label class="switch"><span>Bluetooth headset mic<br><span class="muted small">Experimental. Prompts play in your earbuds and you answer into their mic.</span></span><input type="checkbox" data-dev="btMic" ${device.btMic ? 'checked' : ''}></label>
      <label class="switch"><span>Dark screen in Eyes Up<br><span class="muted small">Black screen at lowest brightness so you train by ear. Tap Pause to wake it.</span></span><input type="checkbox" data-dev="darkEyes" ${device.darkEyes ? 'checked' : ''}></label>
    </div></section>`;
  }
  function nativeReminderSection() {
    const r = device.reminders, on = new Set(state.remDraft || r.days);
    return `<section class="block"><div class="section-head"><h2>Reminders</h2></div><div class="panel">
      <div class="row" style="gap:6px">${WEEKDAYS.map(([d, n]) => `<button class="btn${on.has(d) ? ' primary' : ''}" style="min-width:52px;padding:8px 10px;font-size:0.95rem" data-act="remday" data-id="${d}" aria-pressed="${on.has(d)}">${n}</button>`).join('')}</div>
      <div class="row"><label class="field" style="flex:1"><span class="label">Time</span><input type="time" id="remTime" value="${esc(r.time)}" style="background:var(--surface-2);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px"></label></div>
      <div class="row"><button class="btn primary" data-act="remsave">Save reminders</button>${r.days.length ? '<button class="btn ghost" data-act="remoff">Turn off</button>' : ''}</div>
      <p class="muted small" style="margin:0">${r.days.length ? `On ${WEEKDAYS.filter(([d]) => r.days.includes(d)).map(([, n]) => n).join(', ')} at ${esc(r.time)}.` : 'No reminders set.'} If they don't arrive, allow notifications and autostart for Dribble Mind in the phone settings.</p>
      <div class="row"><button class="btn ghost" data-act="sys" data-id="app">App settings</button></div>
    </div></section>`;
  }
  const REMINDER_LINES = ['15 minutes of handle + head today?', 'Ball in hand, head up. Time to train.', 'Your court vision drills are waiting.', 'Keep the streak going: one block today.'];
  async function saveReminders(days, time) {
    const ln = NP.ln;
    try {
      const pend = await ln.getPending();
      const ids = ((pend && pend.notifications) || []).map((n) => ({ id: n.id })).filter((n) => n.id >= 100 && n.id < 120);
      if (ids.length) await ln.cancel({ notifications: ids });
    } catch (e) { /* nothing pending */ }
    if (!days.length) return true;
    const perm = await ln.requestPermissions().catch(() => null);
    if (!perm || perm.display !== 'granted') { toast('Notifications are off for this app. Allow them in App settings.'); return false; }
    try { await ln.createChannel({ id: 'training', name: 'Training reminders', importance: 4, visibility: 1 }); } catch (e) { /* exists */ }
    const [hh, mm] = time.split(':').map((x) => parseInt(x, 10));
    await ln.schedule({ notifications: days.map((d, i) => ({
      id: 100 + d, title: 'Dribble Mind', body: REMINDER_LINES[i % REMINDER_LINES.length], channelId: 'training', smallIcon: 'ic_stat_dm',
      isExactNotification: false, schedule: { on: { weekday: d, hour: hh || 0, minute: mm || 0 }, allowWhileIdle: true },
    })) });
    return true;
  }
  async function refreshRecInfo() {
    const r = await nat((n) => n.dn.recognitionInfo());
    if (r) { state.recInfo = r; if (state.view === 'settings' && !Runner.active) render(); }
  }

  /* ----- Sheets ----- */
  function openSheet(html, onClick) {
    closeSheet();
    const w = document.createElement('div'); w.className = 'sheet-wrap'; w.id = 'sheet';
    w.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
    w.addEventListener('click', (e) => { if (e.target === w) closeSheet(); else onClick && onClick(e, w); });
    document.body.appendChild(w);
    return w;
  }
  function closeSheet() { $('#sheet')?.remove(); }

  function quickSheet(exId) {
    const e = D.EX_BY_ID[exId];
    const q = { min: 2, ball: true, metro: false };
    const draw = () => `<h2>${esc(e.name)}</h2><p class="muted" style="margin:0">${esc(e.desc)}</p>
      <div class="field"><span class="label">Length</span><div class="seg-ctl">${[1, 2, 3, 5, 10].map((m) => `<button aria-pressed="${q.min === m}" data-q="min" data-v="${m}">${m} min</button>`).join('')}</div></div>
      <label class="switch"><span>With the ball</span><input type="checkbox" data-q="ball" ${q.ball ? 'checked' : ''}></label>
      <label class="switch"><span>Metronome</span><input type="checkbox" data-q="metro" ${q.metro ? 'checked' : ''}></label>
      <button class="btn primary block" data-q="go">Start · level ${(state.profile.levels[exId] ?? 2).toFixed(1)}</button>`;
    const w = openSheet(draw(), (ev) => {
      const b = ev.target.closest('[data-q]'); if (!b) return;
      const k = b.dataset.q;
      if (k === 'min') { q.min = +b.dataset.v; $('.sheet', w).innerHTML = draw(); }
      if (k === 'ball' || k === 'metro') q[k] = b.checked;
      if (k === 'go') { closeSheet(); startPlan({ name: e.name, kind: 'workout', segs: [{ ex: exId, min: q.min, ball: q.ball, metro: q.metro }] }); }
    });
  }

  function builderSheet(prog) {
    const p = prog ? clone(prog) : { id: 'c-' + uid(), custom: true, name: 'My workout', segs: [{ ex: 'react', min: 3, ball: true, metro: true }, { ex: 'math', min: 3, ball: true }, { rest: true, min: 1 }, { ex: 'track', min: 3, ball: true }] };
    const opts = (cur) => D.EX_META.map((e) => `<option value="${e.id}"${cur === e.id ? ' selected' : ''}>${esc(e.name)}</option>`).join('') + `<option value="rest"${cur === 'rest' ? ' selected' : ''}>Rest</option>`;
    const draw = () => `<h2>${prog ? 'Edit workout' : 'New workout'}</h2>
      <div class="field"><label class="label" for="bName">Name</label><input id="bName" value="${esc(p.name)}" style="background:var(--surface-2);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:44px"></div>
      <div>${p.segs.map((s, i) => `<div class="builder-seg"><select data-b="ex" data-i="${i}" aria-label="Drill ${i + 1}">${opts(s.rest ? 'rest' : s.ex)}</select>
        <label class="mini"><input type="number" min="1" max="20" value="${s.min}" data-b="min" data-i="${i}" aria-label="Minutes">min</label>
        ${s.rest ? '<span></span><span></span>' : `<label class="mini"><input type="checkbox" data-b="ball" data-i="${i}" ${s.ball ? 'checked' : ''}>ball</label><label class="mini"><input type="checkbox" data-b="metro" data-i="${i}" ${s.metro ? 'checked' : ''}>♩</label>`}
        <div class="row" style="gap:4px;flex-wrap:nowrap"><button class="icon-btn" data-b="up" data-i="${i}" aria-label="Move up">↑</button><button class="icon-btn" data-b="del" data-i="${i}" aria-label="Remove">✕</button></div></div>`).join('')}</div>
      <div class="row"><button class="btn" data-b="add">+ Drill</button><button class="btn" data-b="rest">+ Rest</button><span class="muted">Total ${D.programMinutes(p)} min</span></div>
      <div class="row"><button class="btn primary" data-b="save" style="flex:1">Save</button>${prog ? '<button class="btn danger" data-b="remove">Delete</button>' : ''}</div>`;
    const w = openSheet(draw(), (ev) => {
      const b = ev.target.closest('[data-b]'); if (!b) return;
      const k = b.dataset.b, i = +b.dataset.i;
      if (['ex', 'min', 'ball', 'metro'].includes(k)) return;
      p.name = $('#bName', w).value.trim() || 'My workout';
      if (k === 'add') p.segs.push({ ex: 'stroop', min: 2, ball: true });
      if (k === 'rest') p.segs.push({ rest: true, min: 1 });
      if (k === 'del') p.segs.splice(i, 1);
      if (k === 'up' && i > 0) [p.segs[i - 1], p.segs[i]] = [p.segs[i], p.segs[i - 1]];
      if (k === 'save') {
        if (!p.segs.some((s) => !s.rest)) return toast('Add at least one drill.');
        const list = state.profile.programs || (state.profile.programs = []);
        const at = list.findIndex((x) => x.id === p.id); if (at >= 0) list[at] = p; else list.push(p);
        Store.saveProfile(true); closeSheet(); render(); return toast('Workout saved');
      }
      if (k === 'remove') { state.profile.programs = state.profile.programs.filter((x) => x.id !== p.id); Store.saveProfile(true); closeSheet(); render(); return toast('Workout deleted'); }
      $('.sheet', w).innerHTML = draw();
    });
    w.addEventListener('change', (ev) => {
      const b = ev.target.closest('[data-b]'); if (!b) return;
      const k = b.dataset.b, i = +b.dataset.i, s = p.segs[i];
      if (k === 'ex') { p.segs[i] = b.value === 'rest' ? { rest: true, min: s.min } : { ex: b.value, min: s.min, ball: s.ball ?? true, metro: !!s.metro }; $('.sheet', w).innerHTML = draw(); }
      if (k === 'min') { s.min = D.clamp(parseInt(b.value, 10) || 1, 1, 20); }
      if (k === 'ball' || k === 'metro') s[k] = b.checked;
      p.name = $('#bName', w).value.trim() || p.name;
      const tot = $('.sheet .row .muted', w); if (tot) tot.textContent = `Total ${D.programMinutes(p)} min`;
    });
  }

  function importSheet() {
    const w = openSheet(`<h2>Import results</h2><p class="muted" style="margin:0">Pick the file you exported on the phone, or paste the copied data.</p>
      <input type="file" accept=".json,application/json,text/plain" id="impFile" class="btn" style="width:100%">
      <textarea id="impText" placeholder="…or paste here" aria-label="Paste data"></textarea>
      <button class="btn primary block" data-i="go">Import</button><div class="muted small" id="impMsg"></div>`, async (ev) => {
      if (!ev.target.closest('[data-i="go"]')) return;
      const msg = $('#impMsg', w);
      try {
        let text = $('#impText', w).value.trim();
        const f = $('#impFile', w).files[0];
        if (!text && f) text = await f.text();
        if (!text) { msg.textContent = 'Choose a file or paste the data first.'; return; }
        msg.textContent = 'Importing…';
        const r = await Store.importData(JSON.parse(text));
        closeSheet(); render();
        toast(`${r.added} new session${r.added === 1 ? '' : 's'} imported${r.levels ? ', levels updated' : ''}`);
      } catch (e) { msg.textContent = e instanceof SyntaxError ? 'That text is not valid data. Copy it again from the phone.' : e.message; }
    });
  }

  function toast(text) {
    $('.toast')?.remove();
    const t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = text;
    document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
  }

  /* ----- Render & events ----- */
  function render() {
    applyTheme();
    const body = state.view === 'stats' ? viewStats() : state.view === 'settings' ? viewSettings() : viewTrain();
    const tabs = [['train', 'Train'], ['stats', 'Stats'], ['settings', 'Settings']].map(([v, l]) => `<button data-act="view" data-id="${v}" ${state.view === v ? 'aria-current="page"' : ''}>${l}</button>`).join('');
    $('#app').innerHTML = `${header()}<main><div class="main-inner">${body}</div></main><nav class="tabs" aria-label="Sections"><div class="tabs-inner">${tabs}</div></nav>`;
  }

  async function onAppClick(e) {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act, id = b.dataset.id;
    Sound.unlock();
    if (a === 'view') { state.view = id; state.confirmWipe = false; render(); window.scrollTo(0, 0); if (id === 'settings' && NATIVE) refreshRecInfo(); return; }
    if (a === 'sys') { nat((n) => n.dn.openSettings({ which: id })); return; }
    if (a === 'dlmodel') {
      const r = await NP.dn.downloadOfflineModel().catch(() => null);
      if (r && r.started) toast('Download started. It can take a few minutes.'); else nat((n) => n.dn.openSettings({ which: 'voice' }));
      setTimeout(refreshRecInfo, 4000); return;
    }
    if (a === 'remday') {
      const d = +id, days = new Set(state.remDraft || device.reminders.days);
      if (days.has(d)) days.delete(d); else days.add(d);
      state.remDraft = [...days];
      b.classList.toggle('primary', days.has(d)); b.setAttribute('aria-pressed', String(days.has(d)));
      return;
    }
    if (a === 'remsave' || a === 'remoff') {
      const days = a === 'remoff' ? [] : (state.remDraft || device.reminders.days);
      state.remDraft = null;
      const time = ($('#remTime') && $('#remTime').value) || device.reminders.time;
      const ok = await saveReminders(days, time);
      if (ok) { device.reminders = { days: days.slice().sort(), time }; saveDevice(); render(); toast(days.length ? 'Reminders saved' : 'Reminders off'); }
      return;
    }
    if (a === 'placement') return startPlan(placementPlan());
    if (a === 'calibrate') return startPlan(calibPlan());
    if (a === 'start') { const p = D.PRESETS.concat(state.profile.programs || []).find((x) => x.id === id); if (p) startPlan(toPlan(p)); return; }
    if (a === 'quick') return quickSheet(id);
    if (a === 'new') return builderSheet(null);
    if (a === 'edit') return builderSheet((state.profile.programs || []).find((x) => x.id === id));
    if (a === 'statsEx') { state.statsEx = id; render(); return; }
    if (a === 'set') {
      device[b.dataset.k] = b.dataset.v; saveDevice();
      if (b.dataset.k === 'input' && b.dataset.v === 'voice' && IN_CLAUDE) toast('The microphone is blocked inside Claude. Voice works in the phone copy.');
      render(); return;
    }
    if (a === 'metrotest') { if (Metro.on) Metro.stop(); else Metro.start(state.profile.metroBpm, state.profile.metroRamp); render(); return; }
    if (a === 'mictest') {
      const out = $('#mictest');
      out.textContent = 'Listening… say something in English.';
      Voice.blocked = false;
      Voice.handler = (r) => { out.textContent = `Heard: “${r.text}”${r.final ? '' : ' …'}`; };
      if (!Voice.start()) { out.textContent = 'Speech recognition is not available here.'; return; }
      setTimeout(() => { if (!Runner.active) { Voice.stop(); Voice.handler = null; if (Voice.blocked) out.textContent = NATIVE ? 'Microphone permission is off. Allow it in App settings.' : IN_CLAUDE ? 'The microphone is blocked inside Claude.' : `Microphone not available (${Voice.lastError}). Allow it for this site in Chrome.`; } }, 7000);
      return;
    }
    if (a === 'export') {
      const data = JSON.stringify(Store.exportObj());
      const name = `dribble-mind-${D.dayKey(Date.now())}.json`;
      if (NATIVE) {
        try { await NP.dn.shareFile({ filename: name, data, title: 'Send results to the Claude version' }); } catch (err) { toast('Could not open sharing. Use Copy data.'); }
        return;
      }
      if (IN_CLAUDE) {
        if (!Store.dl) return toast('Saving files is not available here. Use Copy data.');
        try { await Store.dl.save({ filename: name, data }); } catch (err) { if (err && err.code !== 'declined') toast('The file could not be saved. Use Copy data.'); }
        return;
      }
      const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      const l = document.createElement('a'); l.href = url; l.download = name; document.body.appendChild(l); l.click(); l.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('File saved to Downloads');
      return;
    }
    if (a === 'copy') {
      const data = JSON.stringify(Store.exportObj());
      const ta = $('#copyArea');
      try { await navigator.clipboard.writeText(data); toast('Copied. Paste it into Import on the other device.'); }
      catch (err) { ta.hidden = false; ta.value = data; ta.focus(); ta.select(); toast('Select all and copy the text below.'); }
      return;
    }
    if (a === 'import') return importSheet();
    if (a === 'wipe') { state.confirmWipe = true; render(); return; }
    if (a === 'wipe0') { state.confirmWipe = false; render(); return; }
    if (a === 'wipe2') { await Store.wipe(); state.confirmWipe = false; render(); toast('All data deleted'); return; }
  }
  function onAppInput(e) {
    const t = e.target;
    if (t.dataset.level) {
      const v = +t.value; state.profile.levels[t.dataset.level] = v; $('#lv-' + t.dataset.level).textContent = v.toFixed(1);
      Store.saveProfile(); return;
    }
    if (t.dataset.dev === 'ttsRate') { device.ttsRate = +t.value; $('#rateV').textContent = device.ttsRate.toFixed(2) + '×'; saveDevice(); return; }
    if (t.dataset.prof === 'metroBpm') { state.profile.metroBpm = +t.value; $('#bpmV').textContent = t.value + ' bpm'; Store.saveProfile(); if (Metro.on) Metro.start(state.profile.metroBpm, state.profile.metroRamp); return; }
    if (t.dataset.prof === 'metroRamp') { state.profile.metroRamp = +t.value; $('#rampV').textContent = `+${t.value} bpm / min`; Store.saveProfile(); return; }
  }
  function onAppChange(e) {
    const t = e.target;
    if (['muteBeep', 'onDevice', 'btMic', 'darkEyes'].includes(t.dataset.dev)) { device[t.dataset.dev] = t.checked; saveDevice(); return; }
    if (t.dataset.dev === 'tts' || t.dataset.dev === 'sounds') { device[t.dataset.dev] = t.checked; saveDevice(); if (t.dataset.dev === 'tts' && t.checked) Speaker.speak('Voice prompts on.'); return; }
    if (t.dataset.dev === 'voiceURI') { device.voiceURI = t.value; saveDevice(); Speaker.speak('Crossover. Forty two.'); return; }
    if (t.dataset.dev === 'ttsRate') { Speaker.speak('Between the legs.'); return; }
    if (t.dataset.prof === 'adaptive') { state.profile.adaptive = t.checked; Store.saveProfile(); return; }
    if (t.dataset.move) {
      const set = new Set(state.profile.moves);
      if (t.checked) set.add(t.dataset.move); else set.delete(t.dataset.move);
      if (set.size < 2) { t.checked = true; toast('Keep at least 2 moves.'); return; }
      state.profile.moves = [...set]; Store.saveProfile(); return;
    }
  }

  /* ----- Boot ----- */
  function boot() {
    const app = document.createElement('div'); app.id = 'app'; document.body.appendChild(app);
    app.addEventListener('click', onAppClick); app.addEventListener('input', onAppInput); app.addEventListener('change', onAppChange);
    Speaker.init();
    render();
    Store.init().then(() => { if (!Runner.active) render(); });
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState === 'visible' && Runner.active && navigator.wakeLock) { try { Runner.wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* ignore */ } }
      if (document.visibilityState === 'hidden' && Runner.active && !Runner.paused) Runner.pause();
    });
    window.addEventListener('online', () => { if (state.storeMode === 'cloud') Store.flushPending(); });
    if (NATIVE) {
      NP.app.addListener('backButton', () => {
        if ($('#sheet')) closeSheet();
        else if (Runner.active) Runner.pause();
        else if ($('#run')) Runner.close();
        else if (state.view !== 'train') { state.view = 'train'; render(); }
        else nat((n) => n.app.minimizeApp());
      });
      nat((n) => n.app.getInfo()).then((i) => { if (i) state.appVersion = `${i.version} (build ${i.build})`; });
      matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (!Runner.active) applyTheme(); });
    }
  }
  if (window.__DM_TEST__) window.__dmDebug = { Runner, state, Store, device };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
