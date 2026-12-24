'use client';

import { CheckCircle2, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';

interface SuggestPromptModalProps {
  open: boolean;
  onClose: () => void;
}

export function SuggestPromptModal({ open, onClose }: SuggestPromptModalProps) {
  const [promptText, setPromptText] = useState('');
  const [submitterName, setSubmitterName] = useState('');
  const [submitterContact, setSubmitterContact] = useState('');
  const [website, setWebsite] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 10);

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  function resetForm() {
    setPromptText('');
    setSubmitterName('');
    setSubmitterContact('');
    setWebsite('');
    setError(null);
    setSubmitted(false);
  }

  function handleClose() {
    if (submitted) {
      resetForm();
    } else {
      setError(null);
    }
    onClose();
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;

    const trimmedPrompt = promptText.trim();
    if (trimmedPrompt.length < 20) {
      setError('Please enter at least 20 characters describing your prompt.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/submissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt_text: trimmedPrompt,
          submitter_name: submitterName.trim() || undefined,
          submitter_contact: submitterContact.trim() || undefined,
          website,
        }),
      });

      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(
          body.error ?? 'Unable to submit prompt right now. Please try again.'
        );
        return;
      }

      setSubmitted(true);
    } catch {
      setError('Network error while submitting your prompt. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/45 p-4 backdrop-blur-[2px] dark:bg-black/65"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          handleClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="suggest-prompt-title"
        className="w-full max-w-lg rounded-xl border border-zinc-200/90 bg-white p-5 shadow-lg sm:p-6 dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-none"
      >
        <div className="flex items-start justify-between gap-4 border-b border-zinc-100 pb-4 dark:border-zinc-800">
          <div>
            <h2
              id="suggest-prompt-title"
              className="text-base font-semibold tracking-[-0.015em] text-zinc-950 dark:text-zinc-50"
            >
              Suggest a Portfolio Prompt
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              Submit an investment rule or theme. Approved prompts are run
              across frontier AI models and added to the live benchmark.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close modal"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-900 sm:h-8 sm:w-8 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {submitted ? (
          <div className="mt-5 space-y-4">
            <div className="flex items-start gap-3 rounded-lg border border-emerald-200/80 bg-emerald-50/70 p-4 text-xs leading-relaxed text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              <div>
                <p className="font-medium">Prompt submitted for review</p>
                <p className="mt-0.5 text-emerald-800/90 dark:text-emerald-300/90">
                  Thank you. Your idea is now in the moderation queue and may be
                  run across frontier AI models in an upcoming batch.
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={resetForm}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg border border-zinc-200 bg-white px-4 text-xs font-medium text-zinc-700 transition-colors hover:border-zinc-300 hover:text-zinc-950 sm:h-9 sm:min-h-0 sm:w-auto dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:text-zinc-50"
              >
                Submit another
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-zinc-950 px-4 text-xs font-medium text-white shadow-2xs transition-opacity hover:opacity-90 sm:h-9 sm:min-h-0 sm:w-auto dark:bg-zinc-100 dark:text-zinc-950"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {/* Hidden honeypot input */}
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              className="hidden"
            />

            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="suggest-prompt-text"
                  className="block text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 dark:text-zinc-400"
                >
                  Prompt <span className="text-rose-600 dark:text-rose-400">*</span>
                </label>
                <span className="font-mono text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">
                  {promptText.length} / 1000
                </span>
              </div>
              <textarea
                ref={textareaRef}
                id="suggest-prompt-text"
                rows={4}
                required
                maxLength={1000}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                placeholder="Select 20 Nifty Midcap 150 companies with ROCE > 20%, debt-to-equity < 0.3, and 3-year profit CAGR > 18%."
                className="mt-1.5 w-full resize-none rounded-lg border border-zinc-200 bg-white p-3 text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:text-sm dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
              />
            </div>

            <div>
              <label
                htmlFor="suggest-submitter-name"
                className="block text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 dark:text-zinc-400"
              >
                Your Name (optional)
              </label>
              <input
                id="suggest-submitter-name"
                type="text"
                maxLength={80}
                value={submitterName}
                onChange={(e) => setSubmitterName(e.target.value)}
                placeholder="e.g. Aarav or @aarav"
                className="mt-1.5 flex h-11 w-full rounded-lg border border-zinc-200 bg-white px-3 text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-9 sm:text-sm dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
              />
            </div>

            <div>
              <label
                htmlFor="suggest-submitter-contact"
                className="block text-[11px] font-medium uppercase tracking-[0.06em] text-zinc-500 dark:text-zinc-400"
              >
                Email or Social Handle (optional — private, only if you want
                credit/updates)
              </label>
              <input
                id="suggest-submitter-contact"
                type="text"
                maxLength={120}
                value={submitterContact}
                onChange={(e) => setSubmitterContact(e.target.value)}
                placeholder="you@example.com or x.com/handle"
                className="mt-1.5 flex h-11 w-full rounded-lg border border-zinc-200 bg-white px-3 text-base text-zinc-950 placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10 focus:outline-none sm:h-9 sm:text-sm dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-50 dark:placeholder:text-zinc-500 dark:focus:border-zinc-400 dark:focus:ring-zinc-400/15"
              />
            </div>

            {error ? (
              <p
                role="alert"
                className="text-xs text-rose-700 dark:text-rose-400"
              >
                {error}
              </p>
            ) : null}

            <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={submitting}
                onClick={handleClose}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg px-4 text-xs text-zinc-500 transition-colors hover:text-zinc-950 disabled:opacity-40 sm:h-9 sm:min-h-0 sm:w-auto dark:text-zinc-400 dark:hover:text-zinc-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-zinc-950 px-4 text-xs font-medium text-white shadow-2xs transition-opacity hover:opacity-90 disabled:opacity-50 sm:h-9 sm:min-h-0 sm:w-auto dark:bg-zinc-100 dark:text-zinc-950"
              >
                {submitting ? 'Submitting...' : 'Submit Prompt'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
