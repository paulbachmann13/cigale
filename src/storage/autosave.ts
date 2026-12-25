import { idbDelete, idbGet, idbSet } from './idb';

/** Sauvegarde automatique : le travail non enregistré est gardé sur cet ordinateur (IndexedDB) et proposé à la réouverture. */
export interface Draft {
  id: string;
  name: string;
  size: number;
  at: number;
}

const INDEX = 'drafts-index';
/** Au-delà, on ne sauvegarde pas automatiquement (trop lourd pour le stockage du navigateur). */
export const MAX_DRAFT_BYTES = 150 * 1024 * 1024;

let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  // plusieurs fenêtres partagent la liste : un verrou commun évite qu'une écriture en efface une autre
  const locked = (): Promise<T> => (navigator.locks ? (navigator.locks.request('cigale-drafts', fn) as Promise<T>) : fn());
  const next = chain.then(locked, locked);
  chain = next.catch(() => undefined);
  return next;
}

export const newDraftId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export async function listDrafts(): Promise<Draft[]> {
  return (await idbGet<Draft[]>(INDEX).catch(() => undefined)) ?? [];
}

const HELD = 'cigale-draft:';

/** Signale qu'un document est ouvert (ici ou dans une autre fenêtre) : sa copie de secours ne doit pas être proposée. Renvoie la fonction qui le libère. */
export function holdDraft(id: string): () => void {
  let release = () => undefined as void;
  const done = new Promise<void>((resolve) => (release = resolve));
  void navigator.locks?.request(HELD + id, () => done);
  return release;
}

const heldDrafts = async (): Promise<Set<string>> => {
  const q = await navigator.locks?.query();
  return new Set([...(q?.held ?? []), ...(q?.pending ?? [])].map((l) => l.name ?? ''));
};

export const isDraftHeld = async (id: string): Promise<boolean> => (await heldDrafts()).has(HELD + id);

/** Les copies de secours des documents qui ne sont ouverts dans aucune fenêtre. */
export async function listFreeDrafts(): Promise<Draft[]> {
  const all = await listDrafts();
  const held = await heldDrafts();
  return all.filter((d) => !held.has(HELD + d.id));
}

export const saveDraft = (id: string, name: string, bytes: Uint8Array): Promise<void> =>
  serial(async () => {
    if (bytes.length > MAX_DRAFT_BYTES) return;
    await idbSet(`draft:${id}`, bytes.slice());
    const others = (await listDrafts()).filter((d) => d.id !== id);
    await idbSet(INDEX, [{ id, name, size: bytes.length, at: Date.now() }, ...others]);
  });

export const deleteDraft = (id: string): Promise<void> =>
  serial(async () => {
    await idbDelete(`draft:${id}`).catch(() => undefined);
    await idbSet(INDEX, (await listDrafts()).filter((d) => d.id !== id));
  });

export const readDraft = (id: string): Promise<Uint8Array | undefined> => idbGet<Uint8Array>(`draft:${id}`).catch(() => undefined);
