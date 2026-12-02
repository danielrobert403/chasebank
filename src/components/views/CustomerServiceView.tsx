import React, { useState, useRef, useEffect } from 'react';
import { MessageCircle, ExternalLink, MapPin, Send, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { SupportMessage } from '../../types/admin';
import { BankAccount } from '../../types/bank';
import { FrozenAccountBanner } from '../FrozenAccountBanner';

interface CustomerServiceViewProps {
  messages: SupportMessage[];
  customerServicePhone: string;
  fraudHotlinePhone: string;
  onSendMessage: (text: string) => void;
  accounts?: BankAccount[];
}

export const CustomerServiceView: React.FC<CustomerServiceViewProps> = ({
  messages,
  customerServicePhone,
  fraudHotlinePhone,
  onSendMessage,
  accounts = [],
}) => {
  const [inputText, setInputText] = useState('');
  const [appointmentBooked, setAppointmentBooked] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const quickQuestions = [
    'What is my routing number?',
    'Are there foreign transaction fees on my card?',
    'How do I dispute an unauthorized charge?',
    'How long do mobile deposits take to clear?',
  ];

  const handleSend = (textToSend?: string) => {
    const text = (textToSend ?? inputText).trim();
    if (!text) return;

    onSendMessage(text);
    if (!textToSend) {
      setInputText('');
    }
  };

  const frozenAccounts = accounts.filter(a => a.isAdminFrozen);

  return (
    <div className="space-y-6">
      <FrozenAccountBanner
        frozenAccounts={frozenAccounts}
        contextMessage="This account is currently frozen. Only transaction history is available; contact Chase Priority Support below or via WhatsApp for assistance."
      />

      {/* Header */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-6">
        <h1 className="text-xl font-bold text-slate-900 tracking-tight">Customer Support & Priority Concierge</h1>
        <p className="text-xs text-slate-500 mt-1">
          Connect with dedicated Chase Bank representatives 24 hours a day, 7 days a week.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Live Chat with Customer Service Specialist (7 cols) */}
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200 shadow-xs flex flex-col h-[520px]">
          {/* Chat Header */}
          <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/60 rounded-t-xl">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-[#0A4D8C] text-white flex items-center justify-center font-bold text-xs">
                CS
              </div>
              <div>
                <h3 className="font-bold text-xs text-slate-900">Chase Priority Support Desk</h3>
                <span className="text-[10px] text-emerald-600 font-semibold flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Online · Live Specialist Messaging
                </span>
              </div>
            </div>
          </div>

          {/* Messages list */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.sender === 'user' ? 'items-end' : 'items-start'}`}
              >
                <span className="text-[10px] font-semibold text-slate-400 mb-0.5 px-1">
                  {m.sender === 'user' ? 'You' : m.senderName}
                </span>
                <div
                  className={`max-w-[80%] rounded-2xl p-3 leading-relaxed ${
                    m.sender === 'user'
                      ? 'bg-[#0A4D8C] text-white rounded-tr-xs'
                      : 'bg-slate-100 text-slate-800 rounded-tl-xs'
                  }`}
                >
                  {m.text}
                </div>
                <span className="text-[10px] text-slate-400 mt-1 px-1 font-mono">
                  {m.time}
                </span>
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>

          {/* Quick Question Chips */}
          <div className="px-4 py-2 border-t border-slate-100 bg-slate-50/50 flex gap-2 overflow-x-auto">
            {quickQuestions.map((q, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => handleSend(q)}
                className="whitespace-nowrap px-2.5 py-1 text-[11px] bg-white border border-slate-200 hover:border-blue-400 text-slate-700 rounded-full transition-colors cursor-pointer shrink-0"
              >
                {q}
              </button>
            ))}
          </div>

          {/* Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="p-3 border-t border-slate-100 flex items-center gap-2"
          >
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Ask a question or message customer service..."
              className="flex-1 border border-slate-200 rounded-xl px-3.5 py-2 text-xs text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
            />
            <button
              type="submit"
              className="bg-[#0A4D8C] hover:bg-[#083E72] text-white p-2 rounded-xl transition-colors cursor-pointer"
              aria-label="Send message"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>

        {/* Support Channels & Branch (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 space-y-3">
            <h3 className="font-bold text-sm text-slate-900">Direct WhatsApp Support</h3>
            
            <a
              href={`https://wa.me/${customerServicePhone.replace(/\D/g, '')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="block p-3.5 bg-emerald-50/60 hover:bg-emerald-50 rounded-xl border border-emerald-200/90 text-xs transition-colors group"
            >
              <div className="flex items-center justify-between font-bold text-slate-900 mb-1">
                <div className="flex items-center gap-2">
                  <MessageCircle className="w-4 h-4 text-[#16A34A]" />
                  <span>24/7 General Customer Service (WhatsApp)</span>
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-emerald-700 opacity-70 group-hover:opacity-100" />
              </div>
              <span className="font-mono text-emerald-700 font-bold text-sm block">
                {customerServicePhone}
              </span>
              <p className="text-[11px] text-slate-600 mt-0.5">Tap to message on WhatsApp · Reply in minutes</p>
            </a>

            <a
              href={`https://wa.me/${fraudHotlinePhone.replace(/\D/g, '')}`}
              target="_blank"
              rel="noopener noreferrer"
              className="block p-3.5 bg-slate-50 hover:bg-slate-100/80 rounded-xl border border-slate-200 text-xs transition-colors group"
            >
              <div className="flex items-center justify-between font-bold text-slate-900 mb-1">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-red-600" />
                  <span>Priority Fraud Support (WhatsApp)</span>
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-slate-700" />
              </div>
              <span className="font-mono text-red-600 font-bold text-sm block">
                {fraudHotlinePhone}
              </span>
              <p className="text-[11px] text-slate-500 mt-0.5">24/7 emergency WhatsApp dispatch</p>
            </a>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900 mb-2">
              <MapPin className="w-4 h-4 text-blue-700" />
              <span>Closest Branch & ATM</span>
            </div>
            <div className="text-xs text-slate-600 space-y-1">
              <p className="font-bold text-slate-900">Downtown Financial Tower Branch</p>
              <p>500 University St, Suite 100, Seattle, WA 98101</p>
              <p className="text-slate-400 font-mono text-[11px]">0.4 miles away · Open today until 5:00 PM</p>
              <div className="pt-2">
                {appointmentBooked ? (
                  <div className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-700 font-semibold rounded-lg text-xs">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Appointment request booked with branch representative.</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAppointmentBooked(true)}
                    className="px-3 py-1.5 bg-blue-50 text-blue-800 font-semibold rounded-lg hover:bg-blue-100 transition-colors text-xs cursor-pointer"
                  >
                    Schedule in-person appointment
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
