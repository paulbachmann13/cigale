import { type RecentEntry, addRecent, parseRecents, removeRecent } from '../data/recent';
import { pathOfHandle, tauriHandleFromPath } from '../app/tauri-files';
import { idbDelete, idbGet, idbKeys, idbSet } from './idb';

const KEY = 'cigale-recents';

export function loadRecents(): RecentEntry[] {
  try {
    return parseRecents(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

function save(list: RecentEntry[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* stockage indisponible : la liste ne sera simplement pas gardée */
  }
}

/** Mémorise le fichier ; le « handle » (Chrome, Edge) permet de le rouvrir sans repasser par le sélecteur. */
export async function rememberFile(name: string, size: number, handle?: FileSystemFileHandle): Promise<void> {
  const id = `${name}:${size}`;
  save(addRecent(loadRecents(), { id, name, size, openedAt: Date.now() }));
  if (handle) {
    try {
      // Application Mac : on garde le chemin (le « handle » maison n'est pas stockable)
      const path = pathOfHandle(handle);
      await idbSet(`handle:${id}`, path ?? handle);
    } catch {
      /* ignoré */
    }
  }
}

export async function forgetRecent(id: string): Promise<void> {
  save(removeRecent(loadRecents(), id));
  await idbDelete(`handle:${id}`).catch(() => undefined);
}

/** Vide la liste des récents, et RIEN d'autre : le même magasin garde les brouillons, les versions précédentes et les signatures. */
export async function clearRecents(): Promise<void> {
  save([]);
  for (const key of await idbKeys().catch(() => [])) {
    if (typeof key === 'string' && key.startsWith('handle:')) await idbDelete(key).catch(() => undefined);
  }
}

export async function recentHandle(id: string): Promise<FileSystemFileHandle | undefined> {
  const stored = await idbGet<FileSystemFileHandle | string>(`handle:${id}`).catch(() => undefined);
  return typeof stored === 'string' ? tauriHandleFromPath(stored) : stored;
}
