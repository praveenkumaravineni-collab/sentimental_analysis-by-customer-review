import {
  AlertCircle,
  Bot,
  Check,
  Copy,
  Cpu,
  Layers,
  Send,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { ChatMessage } from '../types/nlp.ts';

interface GeminiChatModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const GeminiChatModal: React.FC<GeminiChatModalProps> = ({ isOpen, onClose }) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [roleType, setRoleType] = useState<'NLP Specialist' | 'Feedback Analyst' | 'ML Engineer'>('NLP Specialist');
  const [modelChoice, setModelChoice] = useState<'gemini-3.5-flash' | 'gemini-3.1-pro-preview' | 'gemini-3.1-flash-lite'>('gemini-3.5-flash');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [messages, isOpen]);

  if (!isOpen) return null;

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleClearHistory = () => {
    setMessages([]);
    setErrorMsg(null);
  };

  const handleSendMessage = async (textToSend?: string) => {
    const text = (textToSend || inputValue).trim();
    if (!text || isLoading) return;

    setErrorMsg(null);
    setInputValue('');

    const userMsg: ChatMessage = {
      id: `usr_${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    const newHistory = [...messages, userMsg];
    setMessages(newHistory);
    setIsLoading(true);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: newHistory.map(m => ({
            role: m.role,
            content: m.content,
          })),
          modelChoice,
          roleType,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to receive response from Gemini');
      }

      const modelMsg: ChatMessage = {
        id: `bot_${Date.now()}`,
        role: 'model',
        content: data.text || 'No response returned.',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        modelUsed: data.modelUsed || modelChoice,
        roleType: data.roleType || roleType,
      };

      setMessages(prev => [...prev, modelMsg]);
    } catch (err: any) {
      console.warn('Chat notice:', err?.message || err);
      setErrorMsg(err.message || 'An error occurred while contacting Gemini');
    } finally {
      setIsLoading(false);
    }
  };

  const suggestedPrompts = [
    {
      label: 'DistilBERT vs TF-IDF Sarcasm',
      text: 'How does DistilBERT self-attention resolve sarcastic phrases like "What a masterpiece! Broke in 2 hours" compared to TF-IDF n-grams?',
    },
    {
      label: 'Negation Inversion Mechanics',
      text: 'Explain the mathematical difference between bidirectional attention weights and simple Bag-of-Words inversion for "not bad at all".',
    },
    {
      label: 'Battery Life Churn Interventions',
      text: 'Our temporal analytics show -9 Net Sentiment Score on Battery Life. What concrete product interventions should we prioritize?',
    },
    {
      label: 'PyTorch Fine-Tuning Pipeline',
      text: 'Provide a production PyTorch code snippet to fine-tune DistilBERT on customer reviews with Hugging Face Trainer and evaluate F1 score.',
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-6 backdrop-blur-md animate-in fade-in duration-200">
      <div className="flex h-[90vh] w-full max-w-4xl flex-col rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between border-b border-slate-800 bg-slate-950/80 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/10 border border-indigo-500/30 text-indigo-400">
              <Bot className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-100">
                  Sentix NLP Intelligence Assistant
                </h3>
                <span className="font-mono text-[10px] text-indigo-300 bg-indigo-500/10 border border-indigo-500/30 px-1.5 py-0.5 rounded">
                  Google Gemini 3.5 / 3.1
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Multi-Turn Architecture, Sentiment Engineering & Telemetry Reasoning
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 mt-2 sm:mt-0">
            <button
              onClick={handleClearHistory}
              title="Clear conversation history"
              className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2 py-1 text-xs text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Clear</span>
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Control Sub-Bar: Role & Model Selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/40 px-4 py-2 sm:px-6 text-xs">
          {/* Role Persona */}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 text-[11px]">Role:</span>
            <div className="flex items-center gap-1 rounded-md bg-slate-900 p-0.5 border border-slate-800">
              {(['NLP Specialist', 'Feedback Analyst', 'ML Engineer'] as const).map((role) => (
                <button
                  key={role}
                  onClick={() => setRoleType(role)}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    roleType === role
                      ? 'bg-slate-800 text-indigo-300 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {role}
                </button>
              ))}
            </div>
          </div>

          {/* Model Choice */}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500 text-[11px]">Engine:</span>
            <div className="flex items-center gap-1 rounded-md bg-slate-900 p-0.5 border border-slate-800">
              <button
                onClick={() => setModelChoice('gemini-3.5-flash')}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                  modelChoice === 'gemini-3.5-flash'
                    ? 'bg-slate-800 text-emerald-400 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title="General tasks: Balanced speed and intelligence"
              >
                3.5 Flash (General)
              </button>
              <button
                onClick={() => setModelChoice('gemini-3.1-pro-preview')}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                  modelChoice === 'gemini-3.1-pro-preview'
                    ? 'bg-slate-800 text-purple-400 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title="Complex tasks: Deep mathematical & architectural reasoning with resilient fallback"
              >
                3.1 Pro (Complex)
              </button>
              <button
                onClick={() => setModelChoice('gemini-3.1-flash-lite')}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                  modelChoice === 'gemini-3.1-flash-lite'
                    ? 'bg-slate-800 text-cyan-400 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
                title="Fast tasks: Sub-second low-latency inference"
              >
                3.1 Lite (Fast)
              </button>
            </div>
          </div>
        </div>

        {/* Message Thread */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {messages.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center text-center px-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 mb-3">
                <Sparkles className="h-6 w-6" />
              </div>
              <h4 className="text-sm font-semibold text-slate-200">
                How can Sentix NLP Intelligence assist you today?
              </h4>
              <p className="mt-1 max-w-md text-xs text-slate-400">
                Ask about DistilBERT attention layers, TF-IDF n-gram vectors, sarcasm heuristics, aspect-based sentiment, or production code recipes.
              </p>

              {/* Starter Prompt Chips */}
              <div className="mt-6 grid w-full max-w-xl grid-cols-1 sm:grid-cols-2 gap-2 text-left">
                {suggestedPrompts.map((p, idx) => (
                  <button
                    key={idx}
                    onClick={() => handleSendMessage(p.text)}
                    className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 text-xs hover:border-slate-700 hover:bg-slate-800/60 transition-all text-slate-300 group"
                  >
                    <div className="font-medium text-indigo-300 group-hover:text-indigo-200 mb-0.5">
                      {p.label}
                    </div>
                    <div className="text-[11px] text-slate-500 line-clamp-2">
                      {p.text}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex gap-3 ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                {!isUser && (
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/10 border border-indigo-500/30 text-indigo-400 mt-1">
                    <Bot className="h-3.5 w-3.5" />
                  </div>
                )}

                <div
                  className={`group relative max-w-[85%] rounded-xl p-3.5 text-xs ${
                    isUser
                      ? 'bg-emerald-600/90 text-slate-50 font-normal shadow-sm'
                      : 'bg-slate-950 border border-slate-800 text-slate-200 shadow-sm'
                  }`}
                >
                  {/* Assistant Message Metadata Header */}
                  {!isUser && (
                    <div className="mb-2 flex items-center justify-between border-b border-slate-800/80 pb-1.5 text-[11px] text-slate-400">
                      <div className="flex items-center gap-1.5 font-mono">
                        <span className="text-indigo-400">{msg.roleType || roleType}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-slate-500">{msg.modelUsed || modelChoice}</span>
                      </div>
                      <button
                        onClick={() => handleCopy(msg.content, msg.id)}
                        className="opacity-0 group-hover:opacity-100 flex items-center gap-1 text-[10px] text-slate-400 hover:text-slate-200 transition-opacity"
                        title="Copy message"
                      >
                        {copiedId === msg.id ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  )}

                  {/* Message Content with Markdown Code Blocks */}
                  <div className="prose prose-invert max-w-none text-xs leading-relaxed whitespace-pre-wrap font-sans">
                    {msg.content}
                  </div>

                  {/* Timestamp */}
                  <div
                    className={`mt-1.5 text-right text-[10px] ${
                      isUser ? 'text-emerald-200' : 'text-slate-500'
                    }`}
                  >
                    {msg.timestamp}
                  </div>
                </div>

                {isUser && (
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-slate-300 mt-1">
                    <User className="h-3.5 w-3.5" />
                  </div>
                )}
              </div>
            );
          })}

          {isLoading && (
            <div className="flex gap-3 justify-start items-center">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/10 border border-indigo-500/30 text-indigo-400">
                <Bot className="h-3.5 w-3.5 animate-pulse" />
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 px-4 py-3 text-xs text-slate-400 flex items-center gap-2">
                <div className="h-1.5 w-1.5 rounded-full bg-indigo-400 animate-bounce" />
                <div className="h-1.5 w-1.5 rounded-full bg-indigo-400 animate-bounce [animation-delay:0.2s]" />
                <div className="h-1.5 w-1.5 rounded-full bg-indigo-400 animate-bounce [animation-delay:0.4s]" />
                <span className="text-[11px] font-mono text-slate-500 ml-1">
                  Synthesizing via {modelChoice}...
                </span>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input Bar */}
        <div className="border-t border-slate-800 bg-slate-950/80 p-3 sm:p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendMessage();
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder={`Ask as ${roleType}... (e.g., Explain DistilBERT attention weights or business recommendations)`}
              disabled={isLoading}
              className="flex-1 rounded-lg border border-slate-800 bg-slate-900 py-2.5 px-3.5 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!inputValue.trim() || isLoading}
              className="flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-2.5 text-xs font-semibold text-white transition-colors disabled:opacity-40 shadow-sm"
            >
              <Send className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
