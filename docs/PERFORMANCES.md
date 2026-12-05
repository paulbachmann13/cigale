# Performances

Mesures automatiques (test `tests/e2e/performance.spec.ts`, Chromium, build de production, Mac Apple Silicon) et cibles.

| Mesure | Cible | Résultat (2026-11-03) |
|---|---|---|
| Première page d'un PDF de 500 pages (fichier de 0,8 Mo) | < 2 s | **≈ 160 ms** (du clic à la première page dessinée) |
| Canevas simultanés après un saut à la page 400 | maîtrisé | < 30 (pdf.js ne garde que les pages proches) |
| Fusion de 10 fichiers de 100 pages | < 10 s | étape 3 |
| Scan de 200 pages et plus | fluide | étape 5 (corpus de scans lourds) |

Les miniatures sont dessinées à la demande et libérées hors écran. Les chiffres sont mesurés sur des PDF synthétiques :
à refaire avec de vrais scans (200–300 dpi) à l'étape 5.

## Fluidité — mesures avant / après (04/12/2026)

`tests/e2e/performance.spec.ts` (Chromium, sans interface). Les chiffres varient de ±50 % selon la charge de la machine :
comparer surtout les ordres de grandeur.

| Mesure | Avant | Après |
|---|---|---|
| Première page, PDF de 500 pages | 247–300 ms | 122–316 ms (inchangé, dans le bruit) |
| Défilement : saut de 10 pages (×5, jusqu'à la page 50), moyenne | 56 ms | 79–108 ms (bruit, code de défilement inchangé) |
| Pointermove d'encre (page de 2000 traits), moyenne | 0,04 ms | 0,03–0,04 ms |
| Dessin du trait en cours, moyenne | 0,05 ms | 0,05 ms |
| Redessin de l'encre de la page, moyenne | 1,50 ms | 0,80–0,90 ms (−45 %) |
| Pivoter / supprimer / annuler (500 p.) | 968 / 847 / 231 ms | 951 / 829 / 212 ms |
| Pivoter / supprimer / annuler (500 p.), 1.9.1 | 960 / 840 / 226 ms | 431–516 / 217–230 / 207–221 ms (chargement et enregistrement sans pause dans le worker) |

Changements :
- fin d'un trait : le nouveau trait est ajouté par-dessus l'encre déjà dessinée (`Annotator.appendInk`) au lieu de redessiner
  les 2000 traits de la page ; redessin complet seulement si la taille a changé ou si une gomme ou un lasso est en cours ;
- `getBoundingClientRect` lu une fois par pointermove (avant : une fois par point regroupé et par point prédit) ;
- miniatures : les 500 vignettes sont créées dans un `DocumentFragment`, ajouté au document en une seule fois ;
- compteurs `annotator.perf` (`live`, `base`, `move` : nombre de passages et durée cumulée) pour les tests.

Essayé puis retiré : attendre le premier rendu de la page avant de dessiner les miniatures. La première page ne s'affichait
pas plus vite et le travail se reportait sur le défilement.

## Étape 5 (version 1.0) — mesures

Mesurées sur un MacBook Apple Silicon, document synthétique de 500 pages (≈ 1 Mo, 30 lignes de texte par page).

| Opération | Mesure | Cible |
|---|---|---|
| Première page d'un PDF de 500 pages (navigateur) | ≈ 130 ms | < 2 s |
| Pivoter une page, 500 pages (worker + rechargement + miniatures, navigateur) | ≈ 0,5 s (1.9.1) | < 3 s |
| Supprimer une page, 500 pages (navigateur) | ≈ 0,2 s (1.9.1) | < 3 s |
| Annuler, 500 pages (navigateur) | ≈ 0,1 s | < 3 s |
| Pivoter 50 pages sur 500 (moteur seul) | ≈ 0,1 s | < 8 s |
| Supprimer 100 pages sur 500 (moteur seul) | ≈ 0,1 s | < 10 s |
| Déplacer 20 pages sur 500 (moteur seul) | ≈ 0,1 s | < 10 s |
| Commenter une page de 500 / lister les commentaires | ≈ 0,1 s / 0,03 s | < 8 s / 5 s |
| Découper 500 pages en 10 parties | ≈ 0,1 s | < 15 s |
| Fusionner 10 fichiers de 100 pages, avec signets | ≈ 0,2 s | < 10 s |
| 40 scans A4 (200 dpi) assemblés | ≈ 3 s | — |

Remarques : les scans de test sont synthétiques (très compressibles) ; avec de vrais scans de plusieurs Mo par page, la durée est dominée par la lecture et l'écriture des images (Cigale ne les recompresse jamais). Mémoire : l'historique annuler/rétablir garde les octets complets de chaque étape (plafond 400 Mo, les plus anciennes sont oubliées) ; la sauvegarde automatique ignore les documents de plus de 150 Mo. Impression : chaque page est dessinée à 200 dpi (33 Mpx au plus) et libérée aussitôt ; 300 pages au plus par impression.
