/** Liens externes d'un PDF : seuls le web et le courrier sont permis (jamais file:, javascript:, ni une autre application). Logique pure. */
export function safeExternalUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}
