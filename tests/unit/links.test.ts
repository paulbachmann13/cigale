import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { safeExternalUrl } from '../../src/data/links';

describe('liens externes d’un PDF', () => {
  it('web et courrier acceptés', () => {
    expect(safeExternalUrl('https://exemple.fr/a?b=1')).toBe('https://exemple.fr/a?b=1');
    expect(safeExternalUrl('http://exemple.fr')).toBe('http://exemple.fr/');
    expect(safeExternalUrl('mailto:a@exemple.fr')).toBe('mailto:a@exemple.fr');
  });
  it('tout le reste est refusé', () => {
    for (const u of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'smb://serveur/x', 'JavaScript:alert(1)', '/relatif', '']) expect(safeExternalUrl(u), u).toBeNull();
  });
  it('l’application de bureau n’autorise que ces mêmes adresses', () => {
    const caps = JSON.parse(readFileSync('src-tauri/capabilities/default.json', 'utf8')) as { permissions: (string | { identifier: string; allow: { url?: string }[] })[] };
    const opener = caps.permissions.filter((p) => (typeof p === 'string' ? p : p.identifier).startsWith('opener:'));
    expect(opener).toEqual([{ identifier: 'opener:allow-open-url', allow: [{ url: 'https://*' }, { url: 'http://*' }, { url: 'mailto:*' }] }]);
  });
});

describe('publication', () => {
  const read = (f: string) => readFileSync(`.github/workflows/${f}.yml`, 'utf8');
  it('la clé de signature n’est lue que dans l’environnement protégé « release »', () => {
    const yml = read('release');
    const jobs = yml.split(/\n  (?=\w+:\n)/).filter((j) => j.includes('secrets.TAURI_SIGNING_PRIVATE_KEY'));
    expect(jobs).toHaveLength(2);
    for (const j of jobs) expect(j).toContain("environment: ${{ startsWith(github.ref, 'refs/tags/v') && 'release' || 'essai' }}");
  });
  it('les actions GitHub sont figées sur une empreinte', () => {
    for (const f of ['ci', 'release']) for (const [, ref] of read(f).matchAll(/uses: \S+@(\S+)/g)) expect(ref).toMatch(/^[0-9a-f]{40}$/);
  });
});
