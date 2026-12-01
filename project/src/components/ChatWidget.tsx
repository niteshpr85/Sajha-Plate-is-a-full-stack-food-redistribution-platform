import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bot, LoaderCircle, MessageCircle, Send, Sparkles, X } from 'lucide-react';
import { apiFetch } from '@/lib/context';

type Message = {
  role: 'user' | 'assistant';
  text: string;
};

const suggestions = [
  'How does Sajha Plate work?',
  'How can an NGO request food?',
  'What should donors do after approval?',
];

export default function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const conversationRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    conversationRef.current?.scrollTo({ top: conversationRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, error, sending, open]);

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    const userMessage: Message = { role: 'user', text: trimmed };
    const history = [...messages, userMessage].slice(-11);
    setMessages(history);
    setDraft('');
    setError('');
    setSending(true);

    try {
      const response = await apiFetch('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ messages: history }),
      });
      const data = await response.json();
      if (!response.ok || typeof data.answer !== 'string') {
        throw new Error(data.message || 'The assistant could not respond. Please try again.');
      }
      const assistantMessage: Message = { role: 'assistant', text: data.answer };
      setMessages((current) => [...current, assistantMessage].slice(-12));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'The assistant could not respond. Please try again.');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendMessage(draft);
  };

  return (
    <>
      {open && (
        <section
          className="fixed bottom-36 right-4 z-50 flex h-[min(34rem,calc(100vh-11rem))] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-cream-200 bg-white shadow-2xl"
          aria-label="Sajha Plate AI chat"
        >
          <header className="flex items-center justify-between bg-forest-700 px-4 py-3 text-white">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15">
                <Bot size={20} />
              </div>
              <div>
                <h2 className="font-semibold">Sajha Plate assistant</h2>
                <p className="text-xs text-cream-100">Ask a question to get started</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg p-2 text-white/90 hover:bg-white/10"
              aria-label="Close chat"
            >
              <X size={18} />
            </button>
          </header>

          <div ref={conversationRef} className="flex-1 space-y-3 overflow-y-auto bg-cream-50 p-4" aria-live="polite">
            <div className="max-w-[90%] rounded-2xl rounded-tl-sm bg-white p-3 text-sm text-forest-800 shadow-soft">
              Hi! I can answer general questions and help explain how Sajha Plate works. What would you like to know?
            </div>
            {messages.map((message, index) => (
              <div
                key={`${index}-${message.role}`}
                className={`max-w-[90%] whitespace-pre-wrap rounded-2xl p-3 text-sm ${
                  message.role === 'user'
                    ? 'ml-auto rounded-tr-sm bg-forest-600 text-white'
                    : 'rounded-tl-sm bg-white text-forest-800 shadow-soft'
                }`}
              >
                {message.text}
              </div>
            ))}
            {sending && (
              <div className="flex items-center gap-2 text-sm text-forest-500" role="status">
                <LoaderCircle size={16} className="animate-spin" /> Thinking…
              </div>
            )}
            {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p>}
            {messages.length === 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => void sendMessage(suggestion)}
                    disabled={sending}
                    className="rounded-full border border-forest-200 bg-white px-3 py-1.5 text-left text-xs text-forest-700 hover:bg-forest-50 disabled:opacity-50"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} className="border-t border-cream-200 bg-white p-3">
            <div className="flex items-center gap-2">
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={2000}
                placeholder="Type your question…"
                aria-label="Your question"
                className="input min-w-0 flex-1"
                disabled={sending}
              />
              <button
                type="submit"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-forest-600 text-white hover:bg-forest-700 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={sending || !draft.trim()}
                aria-label="Send message"
              >
                <Send size={17} />
              </button>
            </div>
            <p className="mt-2 text-center text-[10px] text-forest-500">
              Messages are sent to Gemini. Answers may be inaccurate; don’t share private information.
            </p>
          </form>
        </section>
      )}

      <button
        type="button"
        onClick={() => setOpen((isOpen) => !isOpen)}
        className="fixed bottom-20 right-4 z-50 flex items-center gap-2 rounded-full bg-forest-700 px-4 py-3 font-semibold text-white shadow-card transition-colors hover:bg-forest-800"
        aria-label={open ? 'Close AI chat' : 'Open AI chat'}
        aria-expanded={open}
      >
        {open ? <X size={19} /> : <MessageCircle size={19} />}
        <span>Ask AI</span>
        {!open && <Sparkles size={15} className="text-amber-400" />}
      </button>
    </>
  );
}
