/**
 * Liens externes. Dans un navigateur, ils s'ouvrent dans un nouvel onglet. L'application de bureau n'a pas d'onglets : la page
 * demande l'accord de l'utilisateur en montrant l'adresse réelle, puis la confie au navigateur du système.
 */
import { safeExternalUrl } from '../data/links';
import { fmt, t } from '../i18n/fr';
import { confirmDialog, showMessage } from './dialogs';
import { isTauri } from './tauri-files';

export async function openExternal(url: string): Promise<void> {
  const safe = safeExternalUrl(url);
  if (!safe) return;
  if (!isTauri()) return void window.open(safe, '_blank', 'noopener,noreferrer');
  if (!(await confirmDialog(t.link.title, fmt(t.link.message, { url: safe }), t.link.open, t.link.cancel))) return;
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(safe);
  } catch (err) {
    await showMessage(t.link.title, fmt(t.link.failed, { detail: String((err as Error)?.message ?? err) }));
  }
}

/** Application de bureau : les liens « nouvel onglet » posés par pdf.js sur les pages ne mènent nulle part sans cela. */
export function bindExternalLinks(): void {
  document.addEventListener('click', (e) => {
    if (!isTauri()) return;
    const a = (e.target as HTMLElement | null)?.closest?.<HTMLAnchorElement>('.annotationLayer a[href]');
    if (!a || !safeExternalUrl(a.href) || a.origin === location.origin) return; // lien interne au document : pdf.js s'en charge
    e.preventDefault();
    void openExternal(a.href);
  });
}
