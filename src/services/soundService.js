import { getStoredSettings } from './settingsService';

let audioCtx = null;
let isAudioUnlocked = false;
let lastSoundTime = 0;
let preloadedNotifAudio = null;
let preloadedMsgAudio = null;
let ringtoneAudio = null;
let ringbackAudio = null;
let ringInterval = null;
let activeLoopKind = null; // 'ringtone' | 'ringback' | null

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AudioContextClass =
      window.AudioContext || window.webkitAudioContext || null;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  return audioCtx;
}

export function unlockAudio() {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  isAudioUnlocked = true;
}

if (typeof window !== 'undefined') {
  const unlockEvents = ['pointerdown', 'touchstart', 'keydown', 'click'];
  const handleFirstInteraction = () => {
    unlockAudio();
    unlockEvents.forEach((evt) =>
      window.removeEventListener(evt, handleFirstInteraction, true)
    );
  };
  unlockEvents.forEach((evt) =>
    window.addEventListener(evt, handleFirstInteraction, {
      capture: true,
      once: true,
    })
  );

  try {
    preloadedNotifAudio = new Audio('/notification.wav');
    preloadedNotifAudio.preload = 'auto';
    preloadedMsgAudio = new Audio('/message.wav');
    preloadedMsgAudio.preload = 'auto';
    ringtoneAudio = new Audio('/ringtone.wav');
    ringtoneAudio.preload = 'auto';
    ringtoneAudio.loop = true;
    ringbackAudio = new Audio('/ringback.wav');
    ringbackAudio.preload = 'auto';
    ringbackAudio.loop = true;
  } catch {
    // Ignore audio preloading errors
  }
}

function playSyntheticSound(kind = 'notification') {
  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0.38, now);
    masterGain.connect(ctx.destination);

    if (kind === 'message') {
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(520, now);
      osc1.frequency.exponentialRampToValueAtTime(659.25, now + 0.018);
      gain1.gain.setValueAtTime(0.001, now);
      gain1.gain.linearRampToValueAtTime(0.42, now + 0.004);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc1.connect(gain1);
      gain1.connect(masterGain);
      osc1.start(now);
      osc1.stop(now + 0.14);

      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(987.77, now + 0.06);
      gain2.gain.setValueAtTime(0.001, now + 0.06);
      gain2.gain.linearRampToValueAtTime(0.4, now + 0.065);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      osc2.connect(gain2);
      gain2.connect(masterGain);
      osc2.start(now + 0.06);
      osc2.stop(now + 0.34);
    } else if (kind === 'call-connect') {
      const notes = [
        { time: 0.0, freq: 523.25, dur: 0.14, amp: 0.32 },
        { time: 0.08, freq: 783.99, dur: 0.2, amp: 0.42 },
      ];
      notes.forEach((n) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.freq, now + n.time);
        gain.gain.setValueAtTime(0.001, now + n.time);
        gain.gain.linearRampToValueAtTime(n.amp, now + n.time + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.001, now + n.time + n.dur);
        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(now + n.time);
        osc.stop(now + n.time + n.dur + 0.02);
      });
    } else if (kind === 'call-end') {
      const notes = [
        { time: 0.0, freq: 480, dur: 0.14, amp: 0.34 },
        { time: 0.11, freq: 340, dur: 0.22, amp: 0.38 },
      ];
      notes.forEach((n) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.freq, now + n.time);
        gain.gain.setValueAtTime(0.001, now + n.time);
        gain.gain.linearRampToValueAtTime(n.amp, now + n.time + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.001, now + n.time + n.dur);
        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(now + n.time);
        osc.stop(now + n.time + n.dur + 0.02);
      });
    } else if (kind === 'call-busy') {
      [0, 0.36].forEach((offset) => {
        [480, 620].forEach((freq) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + offset);
          gain.gain.setValueAtTime(0.001, now + offset);
          gain.gain.linearRampToValueAtTime(0.22, now + offset + 0.01);
          gain.gain.setValueAtTime(0.22, now + offset + 0.18);
          gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.22);
          osc.connect(gain);
          gain.connect(masterGain);
          osc.start(now + offset);
          osc.stop(now + offset + 0.24);
        });
      });
    } else {
      const notes = [
        { time: 0.0, freq: 587.33, dur: 0.22, amp: 0.34, type: 'sine' },
        { time: 0.08, freq: 880.0, dur: 0.28, amp: 0.38, type: 'sine' },
        { time: 0.16, freq: 1174.66, dur: 0.38, amp: 0.44, type: 'triangle' },
        { time: 0.165, freq: 2349.32, dur: 0.2, amp: 0.09, type: 'sine' },
      ];
      notes.forEach((n) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = n.type;
        osc.frequency.setValueAtTime(n.freq, now + n.time);
        gain.gain.setValueAtTime(0.001, now + n.time);
        gain.gain.linearRampToValueAtTime(n.amp, now + n.time + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.001, now + n.time + n.dur);
        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(now + n.time);
        osc.stop(now + n.time + n.dur + 0.02);
      });
    }

    return true;
  } catch {
    return false;
  }
}

export function playNotificationSound({
  type = 'notification',
  force = false,
} = {}) {
  const now = Date.now();
  if (!force && now - lastSoundTime < 240) {
    return;
  }
  lastSoundTime = now;

  if (!force) {
    const settings = getStoredSettings();
    if (
      settings.soundEnabled === false ||
      settings.notificationsEnabled === false
    ) {
      return;
    }
  }

  const synthSuccess = playSyntheticSound(type);
  if (!synthSuccess) {
    try {
      const audio = type === 'message' ? preloadedMsgAudio : preloadedNotifAudio;
      if (audio) {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      }
    } catch {
      // Ignore
    }
  }
}

export function stopAllCallSounds() {
  activeLoopKind = null;
  if (ringInterval) {
    clearInterval(ringInterval);
    ringInterval = null;
  }
  for (const el of [ringtoneAudio, ringbackAudio]) {
    if (el) {
      try {
        el.pause();
        el.currentTime = 0;
      } catch {
        // Ignore
      }
    }
  }
}

export function startIncomingRingtone({ nativeAlreadyRinging = false } = {}) {
  if (nativeAlreadyRinging) return;
  const settings = getStoredSettings();
  if (settings.soundEnabled === false || settings.callRingtoneEnabled === false) {
    return;
  }
  if (activeLoopKind === 'ringtone') return;
  stopAllCallSounds();
  activeLoopKind = 'ringtone';

  if (ringtoneAudio) {
    ringtoneAudio.currentTime = 0;
    ringtoneAudio.play().catch(() => {
      // WebAudio pulse fallback if audio element blocked
      const pulse = () => {
        if (activeLoopKind !== 'ringtone') return;
        playSyntheticSound('notification');
      };
      pulse();
      ringInterval = setInterval(pulse, 2400);
    });
  }
}

export function startOutgoingRingback() {
  const settings = getStoredSettings();
  if (settings.soundEnabled === false) return;
  if (activeLoopKind === 'ringback') return;
  stopAllCallSounds();
  activeLoopKind = 'ringback';

  if (ringbackAudio) {
    ringbackAudio.currentTime = 0;
    ringbackAudio.play().catch(() => {
      const pulse = () => {
        if (activeLoopKind !== 'ringback') return;
        const ctx = getAudioContext();
        if (!ctx) return;
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        const now = ctx.currentTime;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.14, now + 0.03);
        gain.gain.setValueAtTime(0.14, now + 0.72);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
        gain.connect(ctx.destination);
        [440, 480].forEach((freq) => {
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now);
          osc.connect(gain);
          osc.start(now);
          osc.stop(now + 0.82);
        });
      };
      pulse();
      ringInterval = setInterval(pulse, 3200);
    });
  }
}

export function playCallConnectedTone() {
  stopAllCallSounds();
  const settings = getStoredSettings();
  if (settings.soundEnabled === false) return;
  if (!playSyntheticSound('call-connect')) {
    try {
      new Audio('/call-connect.wav').play().catch(() => {});
    } catch {
      // Ignore
    }
  }
}

export function playCallEndedTone() {
  stopAllCallSounds();
  const settings = getStoredSettings();
  if (settings.soundEnabled === false) return;
  if (!playSyntheticSound('call-end')) {
    try {
      new Audio('/call-end.wav').play().catch(() => {});
    } catch {
      // Ignore
    }
  }
}

export function playCallBusyTone() {
  stopAllCallSounds();
  const settings = getStoredSettings();
  if (settings.soundEnabled === false) return;
  if (!playSyntheticSound('call-busy')) {
    try {
      new Audio('/call-busy.wav').play().catch(() => {});
    } catch {
      // Ignore
    }
  }
}
