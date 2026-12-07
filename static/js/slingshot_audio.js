/**
 * Sapanlı Sürü - Web Audio API Ses Sentezleyici
 * Harici ses dosyası gerektirmeden sapan, çarpışma, patlama ve zafer sesleri üretir.
 */
const SlingshotAudio = (() => {
  const MUTE_KEY = "sapanli_suru_muted_v1";
  let ctx = null;
  let muted = localStorage.getItem(MUTE_KEY) === "true";

  function ensureCtx() {
    if (muted) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function tone(freqStart, freqEnd, duration, type = "sine", vol = 0.16, delay = 0) {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime + delay;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function noiseBurst(duration, filterFreq = 800, vol = 0.22) {
    const c = ensureCtx();
    if (!c) return;
    const sampleCount = Math.max(1, Math.floor(c.sampleRate * duration));
    const buffer = c.createBuffer(1, sampleCount, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp((-i / sampleCount) * 4);
    }
    const src = c.createBufferSource();
    src.buffer = buffer;

    const filter = c.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = filterFreq;

    const gain = c.createGain();
    gain.gain.value = vol;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(c.destination);
    src.start();
  }

  function playStretch() {
    tone(145, 195, 0.07, "triangle", 0.06);
  }

  function playLaunch() {
    tone(170, 520, 0.18, "triangle", 0.18);
    tone(240, 120, 0.22, "sine", 0.1, 0.04);
  }

  function playImpact(material, intensity = 1) {
    const v = Math.min(0.24, Math.max(0.03, intensity * 0.035));
    if (material === "hay") {
      noiseBurst(0.11, 1400, v * 0.9);
      tone(150, 95, 0.08, "sine", v * 0.6);
    } else if (material === "wood") {
      tone(290, 140, 0.09, "square", v * 0.55);
      noiseBurst(0.08, 1900, v * 0.7);
    } else if (material === "stone") {
      tone(120, 55, 0.12, "triangle", v * 0.95);
      noiseBurst(0.1, 650, v * 0.65);
    } else if (material === "milk_churn") {
      tone(620, 440, 0.14, "triangle", v * 0.7);
    }
  }

  function playBreak(material) {
    if (material === "hay") {
      noiseBurst(0.22, 2200, 0.2);
    } else if (material === "wood") {
      tone(320, 95, 0.14, "sawtooth", 0.14);
      noiseBurst(0.18, 2600, 0.22);
    } else {
      tone(130, 42, 0.22, "triangle", 0.22);
      noiseBurst(0.24, 900, 0.26);
    }
  }

  function playExplosion() {
    tone(140, 28, 0.55, "sawtooth", 0.28);
    noiseBurst(0.55, 1200, 0.36);
  }

  function playVetDefeat() {
    tone(480, 760, 0.12, "sine", 0.16);
    tone(760, 1040, 0.14, "triangle", 0.14, 0.08);
  }

  function playAbility(type) {
    if (type === "jersey" || type === "fast_calf") {
      tone(420, 980, 0.18, "sawtooth", 0.14);
    } else if (type === "heavy_simental") {
      tone(280, 65, 0.24, "triangle", 0.24);
    } else if (type === "montofon") {
      tone(260, 520, 0.14, "triangle", 0.18);
      tone(520, 260, 0.14, "triangle", 0.16, 0.1);
    } else if (type === "triple_calves") {
      tone(520, 780, 0.1, "triangle", 0.14, 0);
      tone(660, 920, 0.1, "triangle", 0.14, 0.05);
      tone(780, 1080, 0.12, "triangle", 0.14, 0.1);
    } else {
      // Holstein Süt Şok Dalgası
      tone(300, 140, 0.2, "sine", 0.18);
      noiseBurst(0.16, 1500, 0.18);
    }
  }

  function playWin() {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      tone(freq, freq * 1.01, 0.22, "triangle", 0.18, i * 0.11);
    });
  }

  function playLose() {
    [349.23, 311.13, 277.18, 220.0].forEach((freq, i) => {
      tone(freq, freq * 0.96, 0.22, "sawtooth", 0.12, i * 0.14);
    });
  }

  function toggleMute() {
    muted = !muted;
    localStorage.setItem(MUTE_KEY, String(muted));
    return muted;
  }

  return {
    playStretch,
    playLaunch,
    playImpact,
    playBreak,
    playExplosion,
    playVetDefeat,
    playAbility,
    playWin,
    playLose,
    toggleMute,
    isMuted: () => muted,
  };
})();
