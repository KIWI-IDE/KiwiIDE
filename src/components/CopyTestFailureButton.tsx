import { useEffect, useState } from 'react';
import { Check, ClipboardCopy } from 'lucide-react';
import type { TestReport } from '../types';

export function CopyTestFailureButton({ test }: { test: TestReport['cases'][number] }) {
  const [state, setState] = useState<'idle' | 'copying' | 'copied' | 'error'>('idle');
  useEffect(() => {
    if (state !== 'copied' && state !== 'error') return;
    const timer = setTimeout(() => setState('idle'), 2500);
    return () => clearTimeout(timer);
  }, [state]);

  if (test.status !== 'failed' || (!test.message && !test.details)) return null;
  const label = state === 'copied' ? 'Copied' : state === 'error' ? 'Copy failed — try again' : state === 'copying' ? 'Copying…' : 'Copy error and stack trace';
  return <button
    type="button"
    className="copy-test-failure"
    disabled={state === 'copying'}
    aria-label={label}
    title={label}
    onClick={async event => {
      event.stopPropagation();
      setState('copying');
      const message = test.message?.trim() || '';
      const details = test.details?.trim() || '';
      const body = message && details && !details.includes(message) ? `${message}\n\n${details}` : details || message;
      try {
        await navigator.clipboard.writeText(`${test.className ? `${test.className} › ` : ''}${test.name}\n\n${body}`);
        setState('copied');
      } catch {
        setState('error');
      }
    }}
  >
    {state === 'copied' ? <Check size={13} /> : <ClipboardCopy size={13} />}
    <span role="status" aria-live="polite">{label}</span>
  </button>;
}
