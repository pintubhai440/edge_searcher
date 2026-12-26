export type JarvisVoiceLang = 'hi-IN' | 'en-GB' | 'en-IN';

export function pickJarvisVoice(lang: JarvisVoiceLang): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return null;
  }
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const preferredKeywords =
    lang === 'hi-IN'
      ? ['google हिन्दी', 'hindi', 'hi-in', 'madhur', 'hemant', 'swara', 'kalpana', 'lekha']
      : lang === 'en-GB'
        ? ['george', 'daniel', 'ryan', 'arthur', 'google uk english male', 'en-gb']
        : ['ravi', 'prabhat', 'en-in', 'george', 'daniel'];

  for (const kw of preferredKeywords) {
    const match = voices.find(
      (v) =>
        v.name.toLowerCase().includes(kw) || v.lang.toLowerCase().includes(kw)
    );
    if (match) return match;
  }

  return voices.find((v) => v.lang.toLowerCase().startsWith('en')) ?? voices[0];
}

export function speakJarvis(
  text: string,
  options: { enabled: boolean; lang: JarvisVoiceLang; onStart?: () => void; onEnd?: () => void }
): void {
  if (!options.enabled || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    options.onEnd?.();
    return;
  }

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = pickJarvisVoice(options.lang);
    if (voice) utterance.voice = voice;
    utterance.lang = options.lang;
    utterance.rate = options.lang === 'hi-IN' ? 1.0 : 1.02;
    utterance.pitch = options.lang === 'hi-IN' ? 0.96 : 0.94;
    utterance.onstart = () => options.onStart?.();
    utterance.onend = () => options.onEnd?.();
    utterance.onerror = () => options.onEnd?.();
    window.speechSynthesis.speak(utterance);
  } catch {
    options.onEnd?.();
  }
}

export function stopJarvisSpeech(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function createSpeechRecognizer(lang: JarvisVoiceLang): SpeechRecognitionLike | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
  if (!Ctor) return null;

  const recognizer = new Ctor();
  recognizer.lang = lang;
  recognizer.interimResults = false;
  recognizer.maxAlternatives = 1;
  return recognizer;
}
