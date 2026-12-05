import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/context';
import { Mic, MicOff, Send, Volume2 } from 'lucide-react';
import { useI18n } from '@/lib/i18n';

export type VoiceDonationFields = {
  title: string | null;
  category: string | null;
  quantity: number | null;
  unit: string | null;
  servings: number | null;
  readyAt: number | null;
  pickupDeadline: number | null;
  area: string | null;
  address: string | null;
  storage: string | null;
  allergens: string | null;
};

type ConversationMessage = { role: 'user' | 'assistant'; text: string };
type Language = 'en' | 'hi';

interface RecognitionResult {
  0: { transcript: string };
  isFinal: boolean;
}

interface RecognitionEvent extends Event {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}

interface RecognitionErrorEvent extends Event {
  error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionInstance;
}

type SpeechWindow = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

interface AssistantResponse {
  ok: boolean;
  fields?: VoiceDonationFields;
  complete?: boolean;
  nextQuestion?: string | null;
  message?: string;
}

interface TranscriptionResponse {
  ok: boolean;
  transcript?: string;
  message?: string;
}

interface Props {
  onComplete: (fields: VoiceDonationFields) => void;
}

async function convertRecordingToWav(recording: Blob): Promise<Blob> {
  const audioContext = new AudioContext();
  try {
    const decoded = await audioContext.decodeAudioData(await recording.arrayBuffer());
    const sampleRate = 16000;
    const sampleCount = Math.ceil(decoded.length * sampleRate / decoded.sampleRate);
    const buffer = new ArrayBuffer(44 + sampleCount * 2);
    const view = new DataView(buffer);
    const writeText = (offset: number, value: string) => {
      for (let index = 0; index < value.length; index += 1) {
        view.setUint8(offset + index, value.charCodeAt(index));
      }
    };

    writeText(0, 'RIFF');
    view.setUint32(4, 36 + sampleCount * 2, true);
    writeText(8, 'WAVE');
    writeText(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeText(36, 'data');
    view.setUint32(40, sampleCount * 2, true);

    const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index));
    for (let outputIndex = 0; outputIndex < sampleCount; outputIndex += 1) {
      const start = Math.floor(outputIndex * decoded.sampleRate / sampleRate);
      const end = Math.max(start + 1, Math.floor((outputIndex + 1) * decoded.sampleRate / sampleRate));
      let total = 0;
      let samples = 0;
      for (const channel of channels) {
        for (let sourceIndex = start; sourceIndex < Math.min(end, channel.length); sourceIndex += 1) {
          total += channel[sourceIndex];
          samples += 1;
        }
      }
      const normalized = Math.max(-1, Math.min(1, total / Math.max(samples, 1)));
      view.setInt16(44 + outputIndex * 2, normalized < 0 ? normalized * 32768 : normalized * 32767, true);
    }

    return new Blob([buffer], { type: 'audio/wav' });
  } finally {
    await audioContext.close();
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Could not read the voice recording.'));
        return;
      }
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(new Error('Could not read the voice recording.'));
    reader.readAsDataURL(blob);
  });
}

const initialFields: VoiceDonationFields = {
  title: null,
  category: null,
  quantity: null,
  unit: null,
  servings: null,
  readyAt: null,
  pickupDeadline: null,
  area: null,
  address: null,
  storage: null,
  allergens: null,
};

export default function VoiceDonationAssistant({ onComplete }: Props) {
  const { language, setLanguage: setAppLanguage, t } = useI18n();
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [draftFields, setDraftFields] = useState<VoiceDonationFields>(initialFields);
  const [input, setInput] = useState('');
  const [listening, setListening] = useState(false);
  const [sending, setSending] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState('');
  const [showGeminiFallback, setShowGeminiFallback] = useState(false);
  const [audioConsent, setAudioConsent] = useState(false);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [startingAudio, setStartingAudio] = useState(false);
  const [transcribingAudio, setTranscribingAudio] = useState(false);
  const [audioTranscriptReady, setAudioTranscriptReady] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  const audioRecorderRef = useRef<MediaRecorder | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioTimeoutRef = useRef<number | null>(null);
  const audioRecordingFailedRef = useRef(false);
  const speechAvailable = typeof window !== 'undefined' && Boolean(
    (window as SpeechWindow).SpeechRecognition || (window as SpeechWindow).webkitSpeechRecognition,
  );
  const audioFallbackAvailable = typeof window !== 'undefined'
    && typeof MediaRecorder !== 'undefined'
    && typeof AudioContext !== 'undefined'
    && Boolean(navigator.mediaDevices?.getUserMedia);

  useEffect(() => {
    if (conversationRef.current) {
      conversationRef.current.scrollTop = conversationRef.current.scrollHeight;
    }
  }, [messages, sending]);

  useEffect(() => () => {
    recognitionRef.current?.stop();
    const recorder = audioRecorderRef.current;
    if (recorder) {
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state === 'recording') recorder.stop();
    }
    audioStreamRef.current?.getTracks().forEach((track) => track.stop());
    if (audioTimeoutRef.current !== null) window.clearTimeout(audioTimeoutRef.current);
    window.speechSynthesis?.cancel();
  }, []);

  const startListening = () => {
    const speechWindow = window as SpeechWindow;
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setShowGeminiFallback(true);
      setError(t('voice.errors.speechUnavailable'));
      return;
    }

    setError('');
    const recognition = new Recognition();
    recognition.lang = language === 'hi' ? 'hi-IN' : 'en-IN';
    recognition.continuous = false;
    recognition.interimResults = false;
    let transcriptReceived = false;
    let recognitionFailed = false;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .slice(event.resultIndex)
        .map((result) => result[0].transcript)
        .join(' ')
        .trim();
      if (transcript) {
        transcriptReceived = true;
        setInput(transcript);
      }
      setListening(false);
    };
    recognition.onerror = (event) => {
      recognitionFailed = true;
      const errorKeys: Record<string, string> = {
        'not-allowed': 'voice.errors.notAllowed',
        'service-not-allowed': 'voice.errors.serviceNotAllowed',
        'no-speech': 'voice.errors.noSpeech',
        'audio-capture': 'voice.errors.audioCapture',
        network: 'voice.errors.network',
        'language-not-supported': 'voice.errors.languageNotSupported',
      };
      if (event.error !== 'aborted') {
        if (event.error === 'network') setShowGeminiFallback(true);
        setError(errorKeys[event.error]
          ? t(errorKeys[event.error])
          : t('voice.errors.speechGeneric', { error: event.error }));
      }
      setListening(false);
    };
    recognition.onend = () => {
      setListening(false);
      if (!transcriptReceived && !recognitionFailed) {
        setError(t('voice.errors.speechEnd'));
      }
    };
    recognitionRef.current = recognition;
    setListening(true);
    try {
      recognition.start();
    } catch {
      setListening(false);
      setError(t('voice.errors.micStart'));
    }
  };

  const speak = (text: string) => {
    if (!('speechSynthesis' in window)) {
      setError(t('voice.errors.ttsUnavailable'));
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language === 'hi' ? 'hi-IN' : 'en-IN';
    window.speechSynthesis.speak(utterance);
  };

  const sendMessage = async () => {
    const text = input.trim();
    if (!text || sending) return;
    const nextMessages: ConversationMessage[] = [...messages, { role: 'user', text }];
    setMessages(nextMessages);
    setInput('');
    setError('');
    setSending(true);

    try {
      const response = await apiFetch('/api/food-assistant/voice-donation', {
        method: 'POST',
        body: JSON.stringify({
          language,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          currentTime: new Date().toISOString(),
          messages: nextMessages,
          currentFields: draftFields,
        }),
      });
      const data = await response.json() as AssistantResponse;
      if (!response.ok || !data.ok || !data.fields) {
        throw new Error(data.message || t('voice.errors.assistantFailed'));
      }

      setAudioTranscriptReady(false);
      setDraftFields(data.fields);
      if (data.complete) {
        setComplete(true);
        onComplete(data.fields);
        setMessages([
          ...nextMessages,
          {
            role: 'assistant',
            text: t('voice.errors.assistantThanks'),
          },
        ]);
      } else {
        setMessages([...nextMessages, {
          role: 'assistant',
          text: data.nextQuestion || t('voice.errors.assistantMore'),
        }]);
      }
    } catch (cause) {
      setMessages(messages);
      setInput(text);
      setError(cause instanceof Error ? cause.message : t('voice.errors.assistantFailed'));
    } finally {
      setSending(false);
    }
  };

  const transcribeRecording = async (recording: Blob) => {
    setTranscribingAudio(true);
    setError('');
    try {
      if (recording.size > 5 * 1024 * 1024) {
        throw new Error(t('voice.errors.recordingLong'));
      }
      const wav = await convertRecordingToWav(recording);
      if (wav.size > 4 * 1024 * 1024) {
        throw new Error(t('voice.errors.recordingShort'));
      }
      const response = await apiFetch('/api/food-assistant/transcribe', {
        method: 'POST',
        body: JSON.stringify({ language, audioData: await blobToBase64(wav) }),
      });
      const data = await response.json() as TranscriptionResponse;
      if (!response.ok || !data.ok || !data.transcript) {
        throw new Error(data.message || t('voice.errors.transcriptionFailed'));
      }
      setInput(data.transcript);
      setAudioTranscriptReady(true);
      setAudioConsent(false);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error
        ? cause.message
        : t('voice.errors.transcriptionGeneric'));
    } finally {
      setTranscribingAudio(false);
    }
  };

  const releaseAudioInput = () => {
    audioStreamRef.current?.getTracks().forEach((track) => track.stop());
    audioStreamRef.current = null;
  };

  const startGeminiRecording = async () => {
    if (recordingAudio) {
      audioRecorderRef.current?.stop();
      return;
    }
    if (startingAudio || transcribingAudio) return;
    if (!audioConsent) {
      setError(t('voice.errors.consentRequired'));
      return;
    }

    setStartingAudio(true);
    setAudioConsent(false);
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioStreamRef.current = stream;
      const supportedTypes = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];
      const mimeType = supportedTypes.find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      audioChunksRef.current = [];
      audioRecordingFailedRef.current = false;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        audioRecordingFailedRef.current = true;
        releaseAudioInput();
        setRecordingAudio(false);
        setError(t('voice.errors.recordingFailed'));
      };
      recorder.onstop = () => {
        setRecordingAudio(false);
        releaseAudioInput();
        if (audioTimeoutRef.current !== null) {
          window.clearTimeout(audioTimeoutRef.current);
          audioTimeoutRef.current = null;
        }
        if (audioRecordingFailedRef.current) return;
        const recording = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        audioChunksRef.current = [];
        if (recording.size === 0) {
          setError(t('voice.errors.noAudio'));
          return;
        }
        void transcribeRecording(recording);
      };
      recorder.start(250);
      audioRecorderRef.current = recorder;
      setRecordingAudio(true);
      setAudioTranscriptReady(false);
      audioTimeoutRef.current = window.setTimeout(() => {
        if (recorder.state === 'recording') {
          setError(t('voice.errors.timeLimit'));
          recorder.stop();
        }
      }, 30_000);
    } catch (cause) {
      releaseAudioInput();
      const errorName = cause instanceof DOMException ? cause.name : '';
      setError(errorName === 'NotAllowedError'
        ? t('voice.errors.microphonePermission')
        : t('voice.errors.recordingStart'));
    } finally {
      setStartingAudio(false);
    }
  };

  const resetConversation = () => {
    recognitionRef.current?.stop();
    audioRecordingFailedRef.current = true;
    audioRecorderRef.current?.stop();
    releaseAudioInput();
    if (audioTimeoutRef.current !== null) window.clearTimeout(audioTimeoutRef.current);
    window.speechSynthesis?.cancel();
    setMessages([]);
    setDraftFields(initialFields);
    setInput('');
    setListening(false);
    setComplete(false);
    setError('');
    setAudioConsent(false);
    setAudioTranscriptReady(false);
    setRecordingAudio(false);
  };

  return (
    <section className="rounded-2xl border border-forest-200 bg-forest-50/70 p-4 sm:p-5" aria-labelledby="voice-assistant-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h4 id="voice-assistant-title" className="flex items-center gap-2 font-semibold text-forest-900">
            <Mic size={18} aria-hidden="true" /> {t('voice.title')}
          </h4>
          <p className="mt-1 text-sm text-forest-700">
            {t('voice.intro')}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium text-forest-800">
          <span>{t('voice.language')}</span>
          <select
            className="input min-h-10 w-auto bg-white"
            value={language}
            disabled={listening || recordingAudio || startingAudio || transcribingAudio}
            onChange={(event) => {
              setAppLanguage(event.target.value as Language);
              setError('');
            }}
            aria-label={t('nav.languageSelect')}
          >
            <option value="en">English</option>
            <option value="hi">हिन्दी</option>
          </select>
        </label>
      </div>

      <div
        ref={conversationRef}
        className="mt-4 max-h-56 space-y-3 overflow-y-auto rounded-xl border border-cream-200 bg-white p-3"
        aria-label={t('voice.conversation')}
        aria-live="polite"
        aria-relevant="additions text"
      >
        {messages.length === 0 ? (
          <p className="text-sm text-forest-600">
            {t('voice.start')}
          </p>
        ) : messages.map((message, index) => (
          <div key={`${index}-${message.role}`} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[90%] rounded-xl px-3 py-2 text-sm ${
              message.role === 'user' ? 'bg-forest-700 text-white' : 'bg-cream-100 text-forest-900'
            }`}>
              <p className="whitespace-pre-wrap">{message.text}</p>
              {message.role === 'assistant' && (
                <button
                  type="button"
                  className="mt-2 inline-flex min-h-8 items-center gap-1 text-xs font-medium text-forest-700 underline underline-offset-2"
                  onClick={() => speak(message.text)}
                >
                  <Volume2 size={14} aria-hidden="true" /> {t('voice.listen')}
                </button>
              )}
            </div>
          </div>
        ))}
        {sending && <p className="text-sm text-forest-600" role="status">{t('voice.understanding')}</p>}
      </div>

      {!complete && (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={listening ? () => recognitionRef.current?.stop() : startListening}
            disabled={sending || recordingAudio || startingAudio || transcribingAudio}
            className="btn-primary min-h-14 shrink-0 justify-center gap-2 px-5 text-base"
            aria-label={listening ? t('voice.stop') : t('voice.press')}
            aria-pressed={listening}
          >
            {listening ? <MicOff size={20} aria-hidden="true" /> : <Mic size={20} aria-hidden="true" />}
            {listening
              ? t('voice.listening')
              : t('voice.press')}
          </button>
          <label className="sr-only" htmlFor="voice-donation-message">
            {t('voice.type')}
          </label>
          <textarea
            id="voice-donation-message"
            className="input min-h-14 flex-1 resize-y"
            rows={2}
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              setAudioTranscriptReady(false);
            }}
            placeholder={t('voice.placeholder')}
            maxLength={1500}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void sendMessage();
              }
            }}
          />
          <button
            type="button"
            className="btn-secondary min-h-14 justify-center gap-2"
            onClick={() => void sendMessage()}
            disabled={!input.trim() || sending || recordingAudio || startingAudio || transcribingAudio}
          >
            <Send size={16} aria-hidden="true" /> {t('voice.send')}
          </button>
        </div>
      )}

      {audioTranscriptReady && (
        <p className="mt-2 text-sm text-forest-700" role="status">
          {t('voice.transcript')}
        </p>
      )}
      {showGeminiFallback && audioFallbackAvailable && !complete && (
        <div className="mt-3 space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3">
          <p className="text-sm text-forest-800">
            {t('voice.geminiNotice')}
          </p>
          <label className="flex items-start gap-2 text-sm text-forest-800">
            <input
              type="checkbox"
              className="mt-1 accent-forest-700"
              checked={audioConsent}
              disabled={recordingAudio || startingAudio || transcribingAudio}
              onChange={(event) => setAudioConsent(event.target.checked)}
            />
            <span>
              {t('voice.consent')}
            </span>
          </label>
          <button
            type="button"
            className={recordingAudio ? 'btn-danger min-h-11' : 'btn-secondary min-h-11'}
            onClick={() => void startGeminiRecording()}
            disabled={startingAudio || transcribingAudio || (!audioConsent && !recordingAudio)}
          >
            {recordingAudio
              ? t('voice.recording')
              : startingAudio
                ? t('voice.starting')
                : transcribingAudio
                  ? t('voice.transcribing')
                  : t('voice.recordGemini')}
          </button>
          {transcribingAudio && (
            <p className="text-xs text-forest-700" role="status">
              {t('voice.transcribingVoice')}
            </p>
          )}
        </div>
      )}

      {error && <p className="mt-2 text-sm text-red-700" role="alert">{error}</p>}
      {!speechAvailable && (
        <p className="mt-2 text-xs text-forest-600">
          {t('voice.speechUnsupported')}
        </p>
      )}
      {complete && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-forest-800" role="status">
            {t('voice.populated')}
          </p>
          <button type="button" className="btn-ghost text-sm" onClick={resetConversation}>
            {t('voice.newConversation')}
          </button>
        </div>
      )}
      {!complete && (
        <p className="mt-2 text-xs text-forest-600">
          {t('voice.manual')}
        </p>
      )}
    </section>
  );
}
