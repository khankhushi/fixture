// Share text + clipboard / native share.
export const SQUARES = ['🟥', '🟧', '🟨']; // out in QF, out in SF, lost the Final
export const WIN_SQUARE = '🟩';

export function attemptSquare(a) {
  return a.won ? WIN_SQUARE : SQUARES[a.out ? a.out.round : 0];
}

export function pageUrl() {
  return location.origin + location.pathname.replace(/index\.html$/, '');
}

export function buildShareText({ day, emoji, attempts, won, max = 5 }) {
  const score = won ? `${attempts.length}/${max}` : `X/${max}`;
  return `Fixture${day ? ` #${day}` : ''} ${emoji} ${score}\n${attempts.map(attemptSquare).join('')}\n${pageUrl()}`;
}

async function copy(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Returns 'shared' | 'copied' | 'cancelled' | 'failed'. */
export async function shareText(text) {
  const mobile = window.matchMedia && matchMedia('(pointer: coarse)').matches;
  if (mobile && navigator.share) {
    try {
      await navigator.share({ text });
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
    }
  }
  return (await copy(text)) ? 'copied' : 'failed';
}
