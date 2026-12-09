import { redirect } from 'next/navigation';
import { errorCode } from '@/lib/repo/sourcing';

// Server-action tail: run the mutation, then go to the path it returns (or back), or back with ?error=<code>.
// Call requireRole BEFORE act: its redirect is an exception and would be swallowed here.
export async function act(back: string, fn: () => Promise<string | void>): Promise<never> {
  let to: string;
  try {
    to = (await fn()) || back;
  } catch (e) {
    to = `${back}${back.includes('?') ? '&' : '?'}error=${errorCode(e)}`;
  }
  redirect(to);
}
