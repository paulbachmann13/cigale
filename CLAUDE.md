# Cigale — consignes pour Claude Code

Cigale est un **éditeur PDF local et gratuit** qui remplace Adobe Acrobat Pro au quotidien. PWA (puis application Mac Tauri),
interface **en français**, 100 % locale, hors ligne. Dépôt public : paulbachmann13/cigale — site : https://paulbachmann13.github.io/cigale/
Même philosophie que Grillon (paulbachmann13/grillon) dont on reprend les conventions.

## Façon de travailler (préférences de Paul)

- **Parler français** ; textes de l'interface uniquement dans `src/i18n/fr.ts` (jamais en dur ailleurs).
- **Autonomie** : décider, noter la décision dans `docs/ARCHITECTURE.md`, avancer. Ne demander que si une décision bloque vraiment.
- **Acrobat est la référence** (ergonomie, disposition, raccourcis, comportement). `docs/ACROBAT-COMPARAISON.md` = feuille de route. Ne reprendre ni code, ni logo, ni icônes d'Adobe.
- **Fiabilité d'abord** : ne jamais perdre ni abîmer un document. Toute opération produit un nouveau document en mémoire ; l'original n'est écrasé que par un enregistrement explicite. Préserver ce qu'on ne comprend pas (XMP, pièces jointes, signets, liens, calques, formulaires) ou avertir AVANT.
- **Licences** : Apache-2.0 / MIT / BSD / ISC uniquement. Jamais GPL/AGPL (MuPDF, Ghostscript…), jamais de paquet « Pro ». Lister dans `NOTICE` ; `npm run check:licenses` tourne en CI. Vérifier version, maintenance et licence avant d'adopter une bibliothèque ; ne jamais inventer d'API (lire les types installés dans `node_modules`).
- **Confidentialité** : documents d'entreprise confidentiels. Aucune requête réseau avec des données, CSP stricte (`vite.config.ts`), aucune télémétrie.
- Traitements lourds dans des Web Workers, avec progression et Annuler ; l'interface ne se fige jamais.
- Le `CHANGELOG.md` est **lu par Paul dans l'application** (Nouveautés) : phrases simples, sans jargon. Une entrée `## [X.Y.Z] — AAAA-MM-JJ` pour la version de `package.json` est obligatoire (testée), avec `### Ajouté` / `### Corrigé` / `### Modifié`.
- Fin d'étape : tests verts, CHANGELOG, `docs/FONCTIONNALITES.md` (limites connues), `docs/ACROBAT-COMPARAISON.md`, `docs/VERIFICATION-MANUELLE.md`, ce fichier, déploiement, puis **résumé en 5 lignes maximum** à Paul. Ne jamais dire « terminé » sans avoir lancé les tests ET vu l'appli réelle (Playwright, captures).
- **Commits** : Conventional Commits en français (`feat:`, `fix:`, `test:`, `docs:`, `ci:`). Pousser sur `main` : la CI déploie sur GitHub Pages si les tests passent.
- Versions des dépendances **figées** (sans `^`).

## Commandes

```bash
npm install
npm run dev            # http://localhost:5173 (copie d'abord les ressources pdf.js dans public/pdfjs/)
npm run typecheck
npm test               # Vitest (src/data)
npm run fixtures       # PDF de test → tests/fixtures/out/ (non versionné)
npm run test:e2e       # Playwright sur le build de production sous /cigale/ ; Chromium + WebKit iPad (smoke)
npm run build          # build de production
npm run check:licenses
npm run tauri dev      # application Mac en développement (Rust requis)
npm run build:mac      # .dmg universel (Mac avec Rust ; sinon GitHub Actions → « Application Mac et Windows »)
npm run build:win      # installateur Windows (à lancer sur un PC Windows avec Rust ; sinon GitHub Actions)
```

Avant de pousser : `npm run typecheck && npm test && npm run fixtures && npm run test:e2e`.
Les tests e2e tournent sur le **build de production** : pas d'import dynamique de `/src/...` ; utiliser `window.cigale.app` (exposé par `src/main.ts`).
Un `vite preview` déjà lancé sur le port 4173 est réutilisé par Playwright (reconstruire `dist` avant : `CIGALE_BASE=/cigale/ npm run build`).

## Architecture (voir docs/ARCHITECTURE.md)

`src/data/` logique pure testée (zoom, ordre des pages, historique…) · `src/pdf/` pdf.js (engine, DocView) et **modification** (`page-ops.ts`, `doc-ops.ts` (fusion, découpe, signets) et `annot-ops.ts` (annotations + apparences) purs + `ops.worker.ts`/`ops-client.ts`) · `src/app/` interface (App, Editing = opérations + enregistrement, `tools.ts` = boîtes Combiner/Diviser, `annotator.ts` = calque et outils de commentaire, `comments.ts` = panneau Commentaires, PageList = miniatures sélectionnables, home, menus, dialogues) · `src/storage/` récents et versions précédentes · `scripts/` fixtures et ressources pdf.js.

## Pièges connus

- **pdfjs-dist 6.x** : pas d'option `isEvalSupported` ; le worker se charge via `pdfjs-dist/build/pdf.worker.min.mjs?url` ; les composants du visualiseur sont dans `pdfjs-dist/web/pdf_viewer.mjs` (+ `pdf_viewer.css`). Les ressources (cmaps, polices, wasm, icc) sont copiées dans `public/pdfjs/` (gitignoré) par `scripts/copy-pdfjs-assets.mjs`.
- `PDFViewer` doit être créé dans un conteneur **déjà visible** (sinon « offsetParent is not set — cannot scroll » et pages absentes) : `DocView` reçoit son parent et l'application affiche l'espace de travail avant.
- pdf.js transfère le tampon au worker : on lui passe une copie (`bytes.slice()`) ; `Session.bytes` garde l'original intact.
- Les erreurs de pdf.js se reconnaissent par `err.name` (`PasswordException`, `InvalidPDFException`…), pas par `instanceof`.
- Raccourcis : AZERTY — utiliser `e.code` pour les chiffres (⌘0/1/2), `e.key` et `e.code` pour + et −. ⌘⇧R = rotation (⇧⌘+ est ambigu sur AZERTY).
- `@cantoo/pdf-lib` (fork maintenu de pdf-lib, MIT) pour modifier les PDF (à partir de l'étape 2) ; pas d'API de signets : écrire `/Outlines` à la main (voir `scripts/make-fixtures.ts`).
- Le chemin de base est `/cigale/` sur GitHub Pages (`CIGALE_BASE`), `/` en local.

## Feuille de route

1 Socle ✔ · 2 Organiser les pages + enregistrer ✔ · 3 Fusionner et découper ✔ · 4 Annotations + panneau Commentaires ✔ · 5 Durcissement ✔ (v1.0.0) · 6 Formulaires, signature, caviardage réel, OCR (1.2 ✔), compression, protection, filigrane, comparaison, conversions, app Mac Tauri ✔ (0.5.0). Détail dans `docs/PLAN.md`.

- **Modifier un PDF** : toute opération passe par `Editing.run` (worker, file d'attente, adoption seulement si le résultat s'ouvre avec le bon nombre de pages). Ne jamais appeler `removePage`/`insertPage` pour réordonner (arbre cassé) : voir `reorderPages`. Toujours `updateMetadata: false`. Après suppression, `pruneUnreachable` (sinon le contenu reste dans le fichier). Pas de `.bak` voisin dans un navigateur : `storage/backups.ts`.
- **Interface = famille Grillon** (barre à 36 px, bouton « Fichier » plein couleur, accueil à colonne colorée) ; couleur propre : terracotta.
- Tests e2e de page : `withoutFilePickers` force le repli Safari/Firefox ; l'enregistrement sur place se teste avec des `FileSystemFileHandle` OPFS (`tests/e2e/enregistrement.spec.ts`). `qpdf` est utilisé par `tests/unit/qpdf.test.ts` s'il est installé (`brew install qpdf`).

- **Fusion/découpe** : toute opération qui crée un document passe par le worker (`mergeOperation`, `splitOperation`, `zipOperation`) et s'ouvre en onglet non enregistré (`openBytes(..., {unsaved: true})`). Appeler `pruneUnreachable` sur tout document créé par copie de pages. Les tests e2e fournissent les fichiers par `filechooser` (`withoutFilePickers`).

- **Commentaires** : toute annotation passe par `Editing.addAnnots/updateAnnot/removeAnnots` (jamais d'écriture directe) ; `annot-ops.ts` est pur et testé (`tests/unit/annot-ops.test.ts`, `qpdf`). Les zones cliquables (`.annot-hit`) n'existent que pour l'outil « Sélectionner ». pdf.js intercepte les clics avec ses propres sections d'annotation : voir la règle CSS `.annotating .annotationLayer section`. Après `reload`, `attachAnnotations` recrée l'`Annotator` et relit la liste (`listAnnotationsOp`). Les tests e2e vérifient le **rendu** par pixels (`countPixels`).

- **Application Mac** : `src/app/tauri-files.ts` (handle maison, écriture atomique, `.bak`, ouvrir avec). Ne jamais importer `@tauri-apps/*` en haut de fichier (imports dynamiques seulement : le code tourne aussi dans le navigateur). Version identique dans `package.json`, `tauri.conf.json`, `Cargo.toml` (test). Pas de service worker dans Tauri. `dragDropEnabled: false` (sinon les miniatures ne se glissent plus). Test local : `npx tauri build --debug --bundles app` puis `open -a …/Cigale.app fichier.pdf`.

- **JAMAIS `doc.save()` direct** dans `src/pdf/` : `saveDoc` (protection.ts) ré-applique la protection par mot de passe, sinon un PDF protégé est écrit en clair (test `no-direct-save`). Tout nouveau document créé par copie de pages : `inheritProtection(out, src)`.
- Sauvegarde automatique : `scheduleDraft` dans `App.refreshState` ; supprimer le brouillon quand on enregistre/ferme/abandonne. Impression : `print.ts` (image 200 dpi + `@media print`).
- Tests : `npm run test:e2e` lance aussi `webkit` (Safari) ; `tests/unit/corpus.test.ts` = PDF difficiles + mutations (graine fixe).

- **Écriture manuscrite (refonte 1.7, voir docs/PLAN.md « Refonte de l'encre »)** : l'encre = `Session.ink.model` (`InkModel`, data/ink-model.ts), source de vérité ; **jamais** d'ajout de trait par `host.add`/`addAnnots`. L'`Annotator` la dessine sur ses canevas (3 par page : normal, multiplié pour le surligneur, trait en cours) avec des `Path2D` en coordonnées PDF mis en cache (`pathOf`) ; le contour est `inkOutline` + `smoothOutline` (data/ink.ts), le même à l'écran et dans le PDF. Toute modification = `model.change(page, nouvelleListe)` → `InkAction` → `host.inkAction` → `Editing.recordInk` → `History.pushInk` (étape légère qui PARTAGE les octets : `markSaved` retient la première étape qui porte ces octets). Annuler/rétablir (`Editing.step`) rejoue les actions sur le modèle, sans recharger. Le PDF reçoit l'encre à la demande : `syncInkInner` (appelé par `flushFormInner`, donc avant toute opération/enregistrement ; aussi `bytesForDraft`) → worker `setInk` → `History.replaceCurrent(bytes, versions)`. Les versions par page (`changedSince(history.inkVersions)`) disent quelles pages réécrire. `settleView(s)` recharge en plus la vue (imprimer, exporter, extraire une zone, caviarder : ils dessinent avec pdf.js). Dans le PDF : annotations `/Ink` standard (une « feuille » par suite de traits de même style : `sheetsFromStrokes`) + clés privées `/CigalePen /CigaleP /CigaleU`, toutes dans l'OCG « Écriture manuscrite (Cigale) » (`pdf/ink-layer.ts`, normalisé à chaque `saveDoc`) que `DocView.hideInkLayer` masque dans pdf.js (sinon double dessin). Après tout rechargement `attachAnnotations` relit les traits (`strokesFromAnnots`) et remet les versions à zéro ; les anciens fichiers sont rangés par `migrateInk`. Gestes longs : les compter dans `Annotator.isBusy`/`gestures` (sinon `App.reload` les coupe ; il attend leur fin). Gomme précise = `eraseFromStroke` (travaille sur `this.work`, une action au relâchement) ; lasso = `InkStore.lasso {strokeIds, annotIds}` (survit au rechargement). Tests e2e : lire `ink.model.strokes(0)`, vérifier l'absence de rechargement avec `markView/sameView` ; stylet simulé par `PointerEvent` `pointerType: 'pen'` (pointerId fictif : `capture()` tolérant) ; la fenêtre de test fait 720 px de haut (rester dans la page). Barre flottante : `app/pen-dock.ts` (`PenDock`, hôte `DockHost` fourni par `App` ; `syncStyleUi` la met à jour et masque les commandes d'écriture du haut ; réglages `floatingBar`/`dock`) — les tests e2e qui pilotent la barre du haut mettent `floatingBar: false`. Formes : `data/shapes.ts` (maintien 550 ms) ; règle = `InkStore.ruler` ; carnets : `pdf/notebook-ops.ts` + `data/paper.ts` (seule source des formes du papier, PDF et aperçus) ; images = annotation `image` (Stamp `/Name /Cigale-image`) ; pages visées = `Editing.targetPages` ; collage d'image : écouteur `paste` (`pasteImage`). **Piège corrigé en 1.7** : `pruneUnreachable` rattache le `/P` des annotations copiées (fusion, découpe, extraction…) — sinon elles étaient effacées en silence ; et `.pdfViewer .page { box-sizing: content-box }` (sinon pages écrasées de 18 px : flou et décalage).
- **Application Windows (1.4)** : `src-tauri/tauri.windows.conf.json` (NSIS, installation « utilisateur courant », français) fusionné automatiquement par Tauri ; `lib.rs` : pas de menu système hors Mac, `tauri-plugin-single-instance` + arguments de ligne de commande pour « Ouvrir avec », chaque fichier reçu est ajouté à la portée `fs` (disques D:, clés USB). Libellés de raccourcis via `IS_MAC` (`fr.ts`). **Jamais testé sur un vrai PC Windows depuis le Mac** : le code Windows ne se compile que sur GitHub Actions.
- **Mises à jour de l'app Mac** : `src/app/updater.ts` (logique testée), vérification discrète 5 s après le démarrage + Fichier → Rechercher les mises à jour. Publier = pousser l'étiquette `vX.Y.Z` (égale à `package.json`) : le workflow « Application Mac et Windows » (`release.yml`, jobs `mac` + `windows` + `publier`) publie le .dmg, `Cigale_X.Y.Z_universal.app.tar.gz`, `Cigale_X.Y.Z_x64-setup.exe` et `latest.json` (entrées darwin-* et windows-x86_64). **Clé de signature** : privée dans `~/.tauri/cigale-updater.key` (À SAUVEGARDER) et secret `TAURI_SIGNING_PRIVATE_KEY` de l'**environnement GitHub « release »** (lisible seulement depuis une étiquette `v*` ; ne JAMAIS le remettre au niveau du dépôt : tout collaborateur pourrait le lire ; un lancement à la main construit sans signature). Actions GitHub figées par empreinte (testé) ; publique dans `tauri.conf.json` — ne JAMAIS la changer. Test sans publier : construire deux copies avec `--config` (clé jetable, `endpoints` locaux, `dangerousInsecureTransportProtocol`) et servir `latest.json` avec `python3 -m http.server` (fait le 03/11 : 1.0.0 → 1.0.1 OK).

- **Règle et couleurs (1.11)** : graduations et angle = `data/ruler.ts` (pur), nuancier = `app/color-picker.ts` (s'applique en validant ou en cliquant ailleurs, Échap annule). Ctrl/Maj/⌘ = formes propres (`constrainDrag`).
- **Stockage local** : un seul magasin IndexedDB pour les récents (`handle:`), brouillons, versions précédentes et signatures : ne jamais le vider en entier. Brouillon d'un formulaire en cours de saisie : `bytesForDraft` remplit une copie, sans toucher au document (1.10.1). `writeTo` relit le fichier avant de l'écraser (`askChangedOnDisk`).
- **Liens externes** : toujours `openExternal` (`app/links.ts`), jamais `window.open` (sans effet dans l'application de bureau).
- **Caviardage / formulaires / signature (1.1)** : voir docs/ARCHITECTURE.md (« version 1.1 »). Tests de fuite : toujours `everything(bytes)` (tests/unit/helpers.ts), jamais une recherche dans les octets bruts. Après un caviardage : `Session.noBackup`, historique remplacé. `isDirty(s)` au lieu de `s.history.dirty`. `flushForm` avant toute opération qui lit `history.current`.
- **OCR (1.2)** : `src/app/ocr.ts` (tesseract.js, import dynamique, ressources locales dans `public/ocr/` copiées par `scripts/copy-pdfjs-assets.mjs`, un seul cœur SIMD-LSTM) + `src/pdf/ocr-ops.ts` (couche invisible `3 Tr`, pur, testé) via `Editing.ocrLayer`. Jamais de CDN : tous les chemins tesseract (`workerPath`, `corePath`, `langPath`) sont fixés.
- Gemini en mode `task --write-in` échoue (permission `read_file` refusée en non interactif) : utiliser `task` en lecture seule avec `--file` et demander les blocs de code dans la réponse ; relire et tester soi-même.

## Pas encore vérifié (à faire à la main, voir docs/VERIFICATION-MANUELLE.md)

- Rendu comparé à Aperçu et à Acrobat avec de vrais scans manuscrits ; Safari (macOS) et iPad réel (tactile : pincer, Apple Pencil).
- Installation PWA ; application Mac : installation du .dmg, premier lancement non signé, double-clic sur un PDF, ⌘S avec création du .bak, fermeture avec modifications.
- Les PDF produits dans Aperçu et Acrobat (voir « Étape 2 » dans docs/VERIFICATION-MANUELLE.md) ; Chrome réel avec un fichier du Mac (les tests utilisent l'espace privé du navigateur).
