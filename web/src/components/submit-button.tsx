'use client';
import { useFormStatus } from 'react-dom';

// Submit button that says what is happening while the server works, and can't be pressed twice.
export function SubmitButton({ children, busy }: { children: React.ReactNode; busy: string }) {
  const { pending } = useFormStatus();
  return <button className={`btn ${pending ? 'btn-busy' : ''}`} disabled={pending} aria-live="polite">{pending ? busy : children}</button>;
}
