// Share text + clipboard / native share.
export const SQUARES = ['🟥', '🟧', '🟨']; // out in round 1, out in round 2, lost the final
export const WIN_SQUARE = '🟩';
export const UNUSED_SQUARE = '⬜'; // tries left over after a win

export function attemptSquare(a) {
  return a.won ? WIN_SQUARE : SQUARES[a.out ? a.out.round : 0];
}

/** Link to the game. With a day number it gets ?d=N, so every day's link is new to WhatsApp and it fetches a fresh preview. */
export function pageUrl(day) {
  return location.origin + location.pathname.replace(/index\.html$/, '') + (day ? `?d=${day}` : '');
}

export function buildShareText({ day, emoji, attempts, won, max = 5 }) {
  const score = won ? `${attempts.length}/${max}` : `X/${max}`;
  // always 5 squares: one per try played, grey for the tries a win didn't need
  const squares = attempts.map(attemptSquare).join('') + UNUSED_SQUARE.repeat(Math.max(0, max - attempts.length));
  const dare = won ? `I fixed it in ${score} — can you?` : `I couldn't fix it today — can you?`;
  return `Fixture${day ? ` #${day}` : ''} ${emoji} ${score}\n${squares}\n${dare}\n${pageUrl(day)}`;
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

/** Opens WhatsApp (the app on phones, WhatsApp Web on computers) with the text ready to send. */
export function shareWhatsApp(text) {
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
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
