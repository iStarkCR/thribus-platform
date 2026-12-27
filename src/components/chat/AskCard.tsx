/** O colaborador parou no meio da tarefa pra perguntar; a resposta faz a mesma execução continuar. */
import { useState } from 'react';
import { Check, Loader2, MessageCircleQuestion } from 'lucide-react';
import { useAppStore } from '@/hooks/useAppStore';
import { answerQuestion, type ChatQuestion } from '@/services/chatInteraction';

export function AskCard({ question, agentName, onAnswered }: { question: ChatQuestion; agentName: string; onAnswered: () => void }) {
  const { questions } = question;
  const [picked, setPicked] = useState<string[][]>(() => questions.map(() => []));
  const [other, setOther] = useState<string[]>(() => questions.map(() => ''));
  const [sending, setSending] = useState(false);
  const oneClick = questions.length === 1 && !questions[0].multiSelect;
  const answerOf = (i: number) => [...picked[i], other[i].trim()].filter(Boolean).join('; ');
  const ready = questions.every((_, i) => answerOf(i));
  const until = new Date(question.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  async function submit(answers: string[]) {
    if (sending) return;
    setSending(true);
    try {
      await answerQuestion(question.id, questions.map((q, i) => ({ question: q.question, answer: answers[i] })));
    } catch (e) {
      useAppStore.getState().addToast('Não consegui responder: ' + (e as Error).message, 'red');
      setSending(false);
    }
    onAnswered();
  }

  function pick(i: number, label: string) {
    if (oneClick) { void submit([label]); return; }
    setPicked((prev) => prev.map((p, k) => {
      if (k !== i) return p;
      if (p.includes(label)) return p.filter((x) => x !== label);
      return questions[i].multiSelect ? [...p, label] : [label];
    }));
    if (!questions[i].multiSelect) setOther((prev) => prev.map((o, k) => (k === i ? '' : o)));
  }

  function type(i: number, text: string) {
    setOther((prev) => prev.map((o, k) => (k === i ? text : o)));
    if (!questions[i].multiSelect && text) setPicked((prev) => prev.map((p, k) => (k === i ? [] : p)));
  }

  return (
    <div role="group" aria-label={`Pergunta do ${agentName}`} className="mb-2 rounded-xl border border-gold/40 bg-gold/[0.07] px-3.5 py-3 max-h-[50vh] overflow-y-auto">
      <div className="flex items-center gap-2 mb-2 text-[12px] font-semibold text-gold-bright">
        <MessageCircleQuestion size={15} className="shrink-0" />
        <span className="flex-1">{agentName} precisa de você pra continuar</span>
        <span className="font-normal text-creme-faint">espera até {until}</span>
      </div>
      <div className="space-y-3.5">
        {questions.map((q, i) => (
          <div key={i}>
            <div className="text-[14px] font-semibold text-creme leading-snug mb-1.5">{q.question}</div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {q.options.map((o) => {
                const on = picked[i].includes(o.label);
                return (
                  <button
                    key={o.label}
                    onClick={() => pick(i, o.label)}
                    disabled={sending}
                    aria-pressed={oneClick ? undefined : on}
                    className={`text-left px-3 py-2 rounded-lg border transition-colors disabled:opacity-50 ${on ? 'border-brand bg-brand/15' : 'border-default bg-surface-2 hover:border-brand/50 hover:bg-surface-hover'}`}
                  >
                    <span className="flex items-center gap-1.5 text-[13px] font-semibold text-creme">
                      {on && <Check size={13} className="shrink-0 text-brand-bright" />}{o.label}
                    </span>
                    {o.description && <span className="block mt-0.5 text-[12px] leading-snug text-creme-mute">{o.description}</span>}
                  </button>
                );
              })}
            </div>
            <input
              value={other[i]}
              onChange={(e) => type(i, e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && ready) { e.preventDefault(); void submit(questions.map((_, k) => answerOf(k))); } }}
              disabled={sending}
              aria-label={`Outra resposta: ${q.question}`}
              placeholder="Outra resposta…"
              className="mt-1.5 w-full bg-surface-2 border border-default rounded-lg px-3 py-2 text-[16px] md:text-[13px] text-creme placeholder-creme-faint outline-none focus:border-brand transition-colors"
            />
          </div>
        ))}
      </div>
      {(!oneClick || other[0].trim() || sending) && (
        <button
          onClick={() => submit(questions.map((_, i) => answerOf(i)))}
          disabled={!ready || sending}
          className="mt-3 px-3.5 py-2 rounded-lg bg-brand text-white text-[13px] font-semibold hover:bg-brand-bright disabled:opacity-40 transition-colors inline-flex items-center gap-1.5"
        >
          {sending && <Loader2 size={13} className="animate-spin" />} Responder
        </button>
      )}
    </div>
  );
}
