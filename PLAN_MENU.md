# Plan menu — 10 idées de logique de menu

> Créé le 2026-12-09, à la suite de l'arc UI/gameplay de `PLAN_ACTION.md` (9/9 livrées).
> Périmètre : uniquement la logique de menu (garage, roue, circuit, pause, options, lobby MP,
> podium/scoreboard, toasts, indices manette). Pas de HUD de course, pas de génération de monde.
> Les numéros M1..M10 reprennent les 10 propositions validées ; l'ordre d'implémentation diffère.

## État des lieux (ancres vérifiées dans le code)

- Pause = booléen pur (`src/pause.js:10-47`) + overlay texte à touches figées
  (`src/main.js:936-986` : Échap/P, G, O).
- Toute la navigation est en front `wasPressed` (`src/garage.js:258-265`,
  `src/circuitmenu.js:103-124`, `src/settings.js:52`) ; `input.isDown` existe déjà
  (`src/input.js:97`) ; `mapGamepad` traduit manette→codes (`src/input.js:39-63`).
- Lobby : le serveur broadcast déjà `vehicleId` par joueur (`server/room.js:418-420` et
  `:590`) mais `drawLobbyChips` (`src/garage.js:1039-1064`) n'affiche que nom + pastille
  couleur + ✓ ; le countdown `confirmUntil` est déjà affiché (`src/garage.js:1029-1033`).
- Garage : `rebuild()` (`src/garage.js:186-208`) filtre (famille + région + query) et trie
  TOUJOURS par nom (ligne 196) — pas de choix de tri, aucun favori. `vehicleById` vit dans
  `src/bump.js:15` avec repli `VEHICLES[0]`.
- Scoreboard : colonnes POS/PILOTE/VOITURE/TEMPS/PTS (`src/main.js:1296-1332`) ; pas d'écart
  au leader ; `bestFor` par voiture (idée 5 de `PLAN_ACTION.md`, `src/records.js`) inutilisé
  en MP ; `vehicleId` déjà dans les résultats (`server/room.js:444`).
- Fin de manche MP : « Suivant » retire toujours la catégorie du pool (`nextRound`/`drawFamily`,
  `server/room.js`) ; solo FINISHED : R/Space → garage (`src/main.js:739-741`).
- Retour incohérent : circuit Échap→'back' solo seulement (`src/circuitmenu.js:104,314-322`) ;
  garage Échap = effacer filtre/query sinon rien (`src/garage.js:275-277`), impossible de
  revenir à la roue ; pause sans menu.
- Options : `SETTINGS_STEP = 10` (`src/settings.js:7`), pas de reset, volumes réglés à l'aveugle.
- Les popups existants sont world-space gameplay (`drawPopups`, `src/main.js:868`) ; aucun
  retour screen-space pour les actions de menu.

## Ordre d'implémentation (indépendance d'abord, le structurel en dernier)

1. **M3** — lobby : voiture de chaque joueur sur les chips (petit, `garage.js` seul).
2. **M5** — scoreboard : Δ au leader + record perso ★ (`main.js` + `records.js`).
3. **M10** — toasts screen-space (nouveau module pur + câblage).
4. **M2** — auto-répétition tenue (helper pur partagé, 3 surfaces).
5. **M9** — options : reset aux défauts + échantillon test (`settings.js` + audio).
6. **M8** — indices gamepad (device-tracking + glyphs).
7. **M1** — pause menu navigable (`pause.js` + `main.js`).
8. **M4** — garage : tri + favoris persistés (`garage.js` + nouveau module favoris).
9. **M6** — MP : revanche depuis le scoreboard (`server/room.js` + `main.js` + test MP).
10. **M7** — pile d'overlays + retour unifié (structurel : redefine le back de toutes les
    surfaces touchées par le reste, donc en dernier).

Chaque idée = un commit explicite (fichiers nommés, jamais `-a`), avec sa section de test
dans `tests/improvements.mjs` (ou `tests/multiplayer.mjs` pour M6) et `npm test` vert avant
de cocher les cases.

---

## M1 — Pause : menu navigable au curseur

**But** : remplacer l'overlay texte à touches figées par un vrai menu (items, curseur,
validation), tout en gardant les raccourcis clavier existants. Joueur manette inclus.

- [x] Fichiers : `src/pause.js` (nouvelle classe `PauseMenu` pure, moule `SettingsMenu`),
  `src/main.js` (draw + branche input racing/pause), `tests/improvements.mjs`.
- [x] Étapes : items [REPRENDRE, OPTIONS, QUITTER vers garage (solo) / ABANDONNER (mp)] ;
  curseur ↑↓ + Entrée/Space valide ; Échap/P reste « rependre » direct, G/O restent raccourcis ;
  item focus en ambré pulsé, autres en gris ; la sim reste gelée pendant que le menu est ouvert.
- [x] Critère : même fonction qu'aujourd'hui au clavier ; la navigation curseur fonctionne au
  clavier ET manette (codes traduits par `mapGamepad`) ; aucun changement de la machine à phases.
- [x] Test : `tests/improvements.mjs` — section pause-menu (curseur, validation → action,
  garde mp/solo), tests pause existants verts.

> **Livrée.** Module `src/pause.js` : `PauseMenu` — classe pure d'état (`mode`, `cursor`,
> getter `items` avec repli solo, `move(dy)` ± boucle, `reset`, `update(input)` → action) — et
> `PAUSE_ITEMS` : listes solo/mp ne différant que par l'item « quitter » (« QUITTER VERS LE
> GARAGE » / « ABANDONNER LA MANCHE », même action `quit`). La machine à états `Pause`
> existante (on/off/guard/steps) reste la référence, inchangée : la sim reste gelée tant que
> `Pause.on`. Rendu : `drawPauseMenu(ctx, w, h, menu, now)` dans `src/main.js` — voile
> `rgba(6,8,12,0.74)`, titre PAUSE `#f5a623` (contour noir), ligne de contexte solo/mp, items
> au focus ambré `#ffd23e` pulsé `0.62+0.38·sin(now/300)` contre gris `#8fa3bf`, pied
> « ↑ ↓ naviguer · Entrée valider · Échap reprendre », le tout en Courier New. Câblage
> `src/main.js` : branche pause (`pauseMenu.update(input)` → dispatch `resume` / `quit` — en mp
> `net.send quit` + retour garage / `options`), branche hold (`pauseMenu.reset()` à l'ouverture
> uniquement, `hold` étant un front) et appel de draw sur la scène gelée. Manette : curseur +
> validation via `mapGamepad` (D-pad → ↑↓, A/RB → Enter/Space) ; Échap/P/G/O restent clavier.
> Aucun écart vs les étapes. Tests : `tests/improvements.mjs` — section M1, 19 assertions
> (curseur initial + move/wrap ±, validation Entrée/Space, reset, Échap/P reprise directe, G/O,
> cas null, libellés solo/mp item 3, repli mode inconnu) ; isolé vert puis `npm test` complet
> vert (`smoke: OK`).

## M2 — Auto-répétition tenue sur listes et valeurs

**But** : tenir ↓ (ou une flèche) pour parcourir une liste/régler une valeur au lieu de masher.

- [x] Fichiers : nouveau `src/repeat.js` (helper pur), `src/garage.js` (liste + région),
  `src/circuitmenu.js` (champs), `src/settings.js` (valeurs), `tests/improvements.mjs`.
- [x] Étapes : `shouldRepeat(tenuMs, delay = 350, rate = 110)` — premier répétitif après
  `delay`, puis un pas tous les `rate` ms ; branché sur `input.isDown` (déjà là,
  `src/input.js:97`) dans les trois surfaces ; un appui simple reste exactement 1 pas.
- [x] Critère : tenu 1 s ≈ 7 pas (1 initial + 6 répétitifs) ; touché = 1 pas ; zéro changement
  du front `wasPressed` pour les autres touches.
- [x] Test : `tests/improvements.mjs` — section repeat (fake input tenu/tappable, comptage de
  pas par surface).

## M3 — Lobby MP : la voiture de chaque joueur sur les chips

**But** : voir sur quoi chaque joueur a pické avant de valider sa propre voiture.

- [x] Fichiers : `src/garage.js` (`drawLobbyChips` + helper pur exporté),
  `tests/improvements.mjs`.
- [x] Étapes : helper `chipVehicleShort(id)` — `VEHICLES.find(v => v.id === id)` (pas le repli
  `VEHICLES[0]` de `vehicleById`), short en gris discret après le nom (`· SHORT`) ; largeur de
  chip recalculée avec le short ; estimation par chip 130→175 px pour le centrage ; le ✓/✗
  reste le signal principal (la couleur ne porte jamais l'info seule).
- [x] Critère : chaque chip montre la voiture pickée ; vehicleId inconnu/absent → pas de short,
  pas de crash ; les chips wrapent toujours sans déborder.
- [x] Test : `tests/improvements.mjs` — section lobby chips (helper pur : id connu/inconnu/
  absent ; draw via le ctx Proxy existant avec `measureText` stubé).

> **Livrée.** Helper pur `chipVehicleShort(id)` (exporté depuis `src/garage.js`) : lookup
> direct dans `VEHICLES`, SANS le repli silencieux `VEHICLES[0]` de `vehicleById` (bump.js) —
> id inconnu/absent/non-string → `''`. `drawLobbyChips` affiche `· SHORT` en gris discret
> (`rgba(223,230,238,0.5)`) après le nom, largeur de chip recalculée avec le short (+10 px de
> gap), estimation par chip du centrage passée de 130 à 175 px (les 2 endroits : init +
> wrap). Le ✓ vert reste le signal principal. Zéro changement serveur : `sendLobbyTo`
> (`server/room.js:589-591`) broadcast déjà `vehicleId` + `ready` par joueur, et
> `case 'ready'` renvoie le lobby à tout le monde (`room.js:148-154`) → `setLobby` reçoit
> toujours l'état à jour. Tests : section « lobby chips » dans `tests/improvements.mjs` —
> helper pur (id connu `toyota-ae86`, tous les ids du catalogue, inconnu, absent,
> non-string) + peinture via ctx Proxy avec `measureText` stubé et `fillText` capturés :
> sans throwing avec vehicleId connu/inconnu/absent, `Alice (toi)`, seul le joueur à id
> valide a un short, jamais de rendu de id brut.

## M4 — Garage : tri + favoris persistés

**But** : retrouver ses voitures d'habitude et ranger la liste de 267 (le tri par nom
existe déjà, figé ligne 196 — l'idée l'ouvre en cycle + ajoute les favoris).

- [x] Fichiers : nouveau `src/favorites.js` (store localStorage injectable, moule
  `SettingsStore`), `src/garage.js` (cycle de tri + étoile + chip « ★ Favoris »),
  `tests/improvements.mjs`.
- [x] Étapes : cycle de tri nom (défaut) / era / vitesse max / grip via touche (T) + bouton
  barre d'action ; favori par ligne via F (ligne curseur) ou clic sur l'étoile ; persistance
  `canyon.favorites.v1` ; chip « ★ Favoris » dans la rangée région (filtre + tri favoris).
- [x] Critère : tri stable, persistance après rechargement (storage injecté dans les tests),
  filtre favoris combinable avec région/query, aucune régression du picker (mémoire #60 :
  `rebuild()` reste appelé au constructeur).
- [x] Test : `tests/improvements.mjs` — section favoris/tri (ordre trié, round-trip storage,
  filtre chip, rebuild au constructeur intact).

> **Livrée.** Deux écarts assumés vs les étapes, tranchés à l'ancrage : les touches T et F
> sont inutilisables — `drainChars` (`src/input.js:88-90`) capture toute touche imprimable,
> donc T/F sont des lettres de recherche (« ford », « turbo ») ; le cycle de tri part sur
> ArrowLeft/Right (zéro match dans `garage.js` : entièrement libres en phase liste, déjà
> mappées depuis le D-pad par `mapGamepad`) + bouton ⇅ dans la barre d'action (zone de
> recherche réduite de 36 px pour loger le bouton), et le favori est clic/tap sur l'étoile
> en fin de ligne uniquement (pas de touche). Store `src/favorites.js` : `FavoritesStore`
> sur le moule exact de `SettingsStore` (stockage injectable, JSON + try/catch, `_load`/
> `_save`, clé versionnée `canyon.favorites.v1`, `has`/`size`/`toggle`/`clear`) ; storage
> `null` → mémoire seul, JSON corrompu/non-tableau → set vide sans throw. Garage : 4 modes
> de tri (Nom défaut / Époque / Vitesse / Grip) + `cycleSort(±1)`, comparateur d'ère sur une
> map de décennies explicite (`parseInt("00s")` donne 0 — piège évité) ; invariant
> « favoris toujours en tête » garanti par un `rebuild()` immédiat dans `toggleFav` (le
> test l'a attrapé d'abord : la bascule seule ne suffisait pas) ; chip « ★ Favoris » en 5e
> position avec compteur, `favOnly` combinable avec région/query ; jamais de cul-de-sac :
> Échap sur liste vide (0 favori avec ★ actif) efface ★/région/query et reconstruit.
> Câblage `src/main.js` : `new Garage(new FavoritesStore(localStorage))` (garde
> `typeof localStorage`), clic étoile → `{type:'fav'}` sans renvoi serveur (la sélection
> ne change pas) — toast de confirmation différé à M10. Tests : section M4 dans
> `tests/improvements.mjs` — store (clé, toggle, round-trip storage, corrompu, null),
> garage (4 modes + boucle du cycle, favori en tête même en mode Vitesse, re-toggle,
> ArrowLeft/Right, filtre ★, liste vide + Échap, clics étoile/milieu/⇅/chip, persistance
> cross-instance), chips (5 positions, ★ + count). Isolé vert puis `npm test` complet vert
> (11 maillons, `smoke: OK`).

## M5 — Scoreboard : écart Δ au leader + record perso ★

**But** : lire l'écart avec le gagnant et voir quand on bat son meilleur temps par voiture.

- [x] Fichiers : `src/main.js` (`drawScoreboard`), `src/records.js` (helper pur de formatage
  Δ), `tests/improvements.mjs`.
- [x] Étapes : colonne Δ (temps − temps du 1er, format `+1.24s` ; DNF si non classé) ;
  helper pur `fmtDelta(time, best)` ; ★ sur une ligne quand le temps bat le `bestFor`
  (circuit, voiture) de cette voiture en MP (clé = circuitKey + vehicleId, données déjà
  disponibles côté client via le broadcast ou records locaux solo — périmètre MP : utiliser
  les données du scoreboard, pas de novo store serveur).
- [x] Critère : Δ du vainqueur = « — » ; DNF = « DNF » sans Δ ; ★ uniquement si record perso
  battu (pas record circuit — celui-là existe déjà) ; colonnes existantes inchangées.
- [x] Test : `tests/improvements.mjs` — section Δ/★ (fmtDelta pur : positif/négatif/DNF/null,
  logique ★ avec records mockés, draw Proxy).

> **Livrée.** Deux écarts assumés vs les étapes, tranchés à l'ancrage. (1) `src/main.js`
> n'est pas importable depuis un test Node (canvas au niveau module) : la logique testée vit
> dans `src/records.js` — helpers purs `fmtDelta(time, ref)` (signés `+1.24s`/`-0.53s`,
> « — » pour le leader ou sans référence, « DNF » ligne non finie / temps non fini) et
> `starRow(isMe, row, newVehicleRecord)` (ma ligne uniquement, ligne finie uniquement, record
> perso battu de ce tour) — donc pas de draw Proxy. (2) Le ★ ne compare pas à
> `bestForVehicle` : `recordForVehicle` remplace seulement si meilleur et renvoie `isNew` —
> même sémantique, un seul appel. Câblage `src/main.js` : `mpRaceConfig` posé à chaque
> countdown (payload `m.circuit`), `mpNewVehicleRecord` réarmé à false ; à FINISHED côté MP,
> après l'envoi du finish, `soloRecords.recordForVehicle(circuitKey(mpRaceConfig),
> car.vehicle.id, garage.name || 'Pilot', gameState.time)` → `isNew` (store navigateur local,
> le même que les records solo ; le record circuit serveur reste la bande au-dessus du
> tableau — deux signaux distincts, pas de novo store serveur). `drawScoreboard` : 6 colonnes
> (PILOTE 0.25 / VOITURE 0.20 / TEMPS 0.15 / Δ 0.14 / PTS 0.12, même somme qu'avant),
> référence Δ = temps le plus rapide parmi les lignes finies (robuste à l'ordre d'arrivée),
> ★ en bold 13 ambré `#ffd23e` collé à la cellule temps (`measureText`), colonnes existantes
> inchangées. Tests : section M5 dans `tests/improvements.mjs` — fmtDelta (6 :
> positif/négatif/leader/DNF/sans référence/NaN), starRow (4 : ma ligne + record / autre
> joueur / DNF / pas de record), sémantique records (6 : premier temps, amélioré, dégradé,
> bestForVehicle, voiture et circuit indépendants — `RecordsStore(null)`). Isolé vert puis
> `npm test` complet vert (`smoke: OK`).

## M6 — MP : « Revanche » depuis le scoreboard

**But** : refaire la même catégorie (nouveau seed) sans qu'elle soit retirée du pool.

- [x] Fichiers : `server/room.js` (`nextRound(rematch)` + action client `'rematch'`),
  `src/main.js` (2e bouton REVANCHE sur le scoreboard + branche input scoring),
  `tests/multiplayer.mjs`.
- [x] Étapes : côté serveur : si `rematch`, `drawFamily` est ignoré (la catégorie stay dans le
  pool), nouveau seed tiré, reset des joueurs, broadcast lobby comme `nextRound` ; côté client :
  bouton + touche (R) envoient `{t:'rematch'}` ; « Suivant » inchangé (élimination + re-tirage).
- [x] Critère : revanche = même famille, seed différent, ready remis à false pour tout le monde ;
  Suivant = comportement actuel exact ; spectateurs inclus dans le broadcast.
- [x] Test : `tests/multiplayer.mjs` — 2 manches : revanche (famille identique, seed changé,
  ✓ tombés) puis Suivant (famille tirée du pool restant, élimination appliquée).

> **Livrée.** Rien d'écarté des étapes. Serveur : action `'rematch'` (garde phase `scoring`,
> comme `next`) appelle `nextRound(true)` — `drawFamily()` ignoré (la catégorie reste dans le
> pool), nouveau seed, reset des joueurs, lobby + `{t:'family'}` broadcastés par les mêmes
> chemins que `nextRound` (`sendLobbyTo` / `broadcast` couvrent tout `this.players` — pas de
> rôle spectateur distinct, donc « inclus dans le broadcast » structurellement vrai). Client :
> `scoreButtons(w, h)` — géométrie partagée entre `drawScoreboard` et le handler clic (le
> hit-test ne peut pas dériver du dessiné) : SUIVANT plein ambré + REVANCHE contour ambré,
> légendes par touche (« Entrée : suivant » / « R : revanche »). Clic dans le rectangle
> Revanche → `{t:'rematch'}`, ailleurs sur le tableau → `{t:'next'}` (inchangé) ; clavier R →
> rematch, Entrée/Espace/N → next. Tests : `tests/multiplayer.mjs` — helper `raceOneRound(seed)`
> (start → fenêtre circuit → config du décidez → countdown → go → deux finishes + un quit →
> ending → scoreboard) rejoué deux fois : manche 1 finie sur `rematch` (famille identique,
> `room.family` inchangé, seed nouveau, tous les ✓ tombés, le broadcast family porte la même
> catégorie), manche 2 finie sur `next` (famille tirée du pool restant ≠ catégorie rematched,
> seed nouveau, ready tombés — Suivant au comportement exact après une revanche). 8 assertions
> nouvelles ; isolé vert puis `npm test` complet vert (`smoke: OK`).

## M7 — Retour unifié + pile d'overlays

**But** : Échap/B recule toujours d'un niveau, jamais de cul-de-sac ; les overlays s'empilent
et se dé-empilent proprement (le piège « menu flow as booleans breaks on the third overlay »).

- [ ] Fichiers : `src/main.js` (pile d'écrans + branches input/draw), `src/garage.js`
  (Échap picker→roue), `src/pause.js`, `src/settings.js`, `src/circuitmenu.js` (bouton retour
  aussi en mp en lecture seule ? non — window serveur : retour solo seulement, inchangé).
- [ ] Étapes : pile minimale `[{screen, focus}]` : options empilées sur pause/course/garage,
  pop → écran précédent avec curseur restauré ; hiérarchie : picker → roue → (nom déjà saisi en
  MP : ne pas reculer au-delà) ; circuit solo → garage ; Échap/B = pop, les contracts
  `'back'`/`'confirm'` des modules purs sont conservés.
- [ ] Critère : depuis options (ouverte depuis pause) Échap revient en pause avec le même
  curseur ; depuis le picker sans filtre Échap revient à la roue ; en MP on ne perd jamais
  l'état de connexion/lobby ; aucun écran sans issue.
- [ ] Test : `tests/improvements.mjs` — section pile (push/pop, restauration du focus,
  hiérarchie picker→roue) + parcours manuel navigateur (vérification user).

## M8 — Gamepad : indices qui suivent l'appareil

**But** : le joueur manette voit les bons glyphes (A/B/X/Y) au lieu de « ENTRÉE »/« Échap ».

- [ ] Fichiers : `src/input.js` (`lastDevice` + helper pur `hintFor`), `src/garage.js` et
  `src/main.js` (rangées d'indices : barre d'action garage, pause, options, circuit, intro).
- [ ] Étapes : `lastDevice` ('key' | 'gp') mis à jour à chaque front (une touche clavier
  physique ou un bouton gamepad actif) ; `hintFor(device, action)` pur → texte d'indice ;
  mapping gamepad : A=valider/Entrée, B=retour/Échap, Y=options, X=aléatoire (circuit),
  D-pad=↑↓←→ ; les textes clavier existants deviennent le variante 'key'.
- [ ] Critère : chaque indice affiche la touche effective de l'appareil courant ; bascule
  immédiate au prochain input ; aucun indice « clavier seul » quand la manette a la main.
- [ ] Test : `tests/improvements.mjs` — section hints (hintFor pur par appareil/device,
  front de bascule key↔gp), tests `mapGamepad` existants verts.

## M9 — Options : reset aux défauts + échantillon test

**But** : revenir aux réglages par défaut en un item, et entendre ce qu'on règle.

- [x] Fichiers : `src/settings.js` (5e item « Réinitialiser »), `src/main.js` (validation :
  reset + échantillon), `src/engineaudio.js` (helper court si nécessaire),
  `tests/improvements.mjs`.
- [x] Étapes : item « Réinitialiser les réglages » (Entrée → écrit `SETTINGS_DEFAULTS`, toast
  si M10 déjà livré) ; sur un item volume, valider (Entrée sans ←→) joue un échantillon
  ~1 s (moteur ou musique selon l'item) via le chemin audio existant ; ←→ restent le réglage.
- [x] Critère : reset → exactly `SETTINGS_DEFAULTS` + persistance ; l'échantillon ne coupe pas
  la musique en cours (mixer existant) ; volumes appliqués immédiatement comme aujourd'hui.
- [x] Test : `tests/improvements.mjs` — section options (reset → défauts exacts, validation
  volume → sample joué via faux audio, menu 5 items navigable).

> **Livrée.** `src/settings.js` : 5e item « Réinitialiser » (`action:'reset'`, `rows()` masque
> son `%`), `resetValues()` réécrit `SETTINGS_DEFAULTS` en mémoire ET en persistance, et
> `update()` devient contextuel — `reset` sur l'item reset, `sample` sur un item volume, `back`
> sinon (Échap inchangé) ; routage pur `playItemSample(item, {engine, music})` (engineVolume →
> engine, titleVolume → music, `false` sinon). Audio : `TitleMusic.playSample()` prélève le
> thème sur un élément `Audio` dédié (la musique en cours n'est jamais coupée),
> `EngineAudio.playSample()` synthétise un bref régime hors master, no-op si `dead`. Câblage
> `src/main.js` : reset → `resetValues()` + `applySettings()` en live + toast
> `settingsResetToastText()` (« réglages réinitialisés », M10 livré) ; sample →
> `playItemSample`. Écart assumé : le reset applique les volumes immédiatement (`applySettings()`
> en live), sans attendre la fermeture du menu. Tests : `tests/improvements.mjs` — section M9,
> 23 assertions (reset → défauts exacts + persistance, toast, Entrée contextuelle, routage
> d'échantillon, `playSample()` headless des deux modules) ; 3 régressions du bloc réglages
> corrigées (wrap sur `reset` l.414, Entrée volume → `sample` l.428, `move(-7)` modulo 5 items
> l.1222) + commentaire « mod 4 items » périmé. Isolé vert puis `npm test` complet vert
> (`EXIT=0`, `smoke: OK`).

## M10 — Toasts screen-space

**But** : un retour transitoire discret pour les actions de menu (contrairement aux popups
world-space de gameplay).

- [x] Fichiers : nouveau `src/toasts.js` (file pure : push/ttl/plafond), `src/main.js`
  (câblage + draw dans `drawScene`), sites d'appel (record solo, randomize garage/circuit,
  reset options, join/leave MP), `tests/improvements.mjs`.
- [x] Étapes : API `ToastQueue` : `push(text)`, `update(dt)`, `draw(ctx,w,h)` ; ttl ~2.5 s,
  max 3 empilés (top-center, fondu entrée/sortie) ; câblages : `soloNewRecord` (déjà détecté,
  `src/main.js:97`), bouton aléatoire garage, randomize circuit (M-noveau), reset options (M9),
  évènements MP join/leave si déjà broadcastés.
- [x] Critère : les toasts n'interceptent aucun input (purement visuels) ; plafond 3 ;
  expiration propre ; zéro régression du draw principal.
- [x] Test : `tests/improvements.mjs` — section toasts (file pure : push/expiration/plafond,
  draw via ctx Proxy, câblage record solo déclenche un push).

> **Livrée.** Module `src/toasts.js` : `ToastQueue` — `push`/`update`/`draw` (+ `alphaOf`), ttl
> 2.5 s, plafond 3 avec éviction FIFO, fondu symétrique 0.25 s entrée/sortie, empilement
> top-center, typo `system-ui` + accent ambre `#f5a623` calés sur le panneau records. Câblages :
> record solo (`if (rec.isNew)` → `recordToastText`), bouton 🎲 garage, favori garage (toast de
> confirmation différé de M4), randomize circuit (`dispatchCircuitAction`), départ MP
> (`net.on('left')`) ; `toasts.update(dt)` dans `frameBody` et `toasts.draw` en fin de
> `drawScene`. Écarts assumés : (1) le bouton 🎲 du garage renvoie désormais `'random'` au lieu
> de `'select'` — sans renvoi distinct le tirage déclencherait le resync MP de la branche
> `'select'` ; la branche `'random'` refait le resync (`net.send vehicle`) + le toast. (2)
> « reset options » sauté : domaine de M9 (item « Réinitialiser »), non livré — M9 câblera ce
> toast « si M10 déjà livré ». (3) Seul le `left` MP est câblé : le serveur ne broadcaste pas le
> `join` (seul `left` l'est, désormais avec `name: p.name` pour le libellé). Tests :
> `tests/improvements.mjs` — section M10, 24 assertions nouvelles (libellés pinnés au caractère,
> file push/plafond 3, TTL + `dt` NaN, fondu 0/1/1/0.5, draw via ctx Proxy recorder) ; isolé
> vert puis `npm test` complet vert (`smoke: OK`).

---

## Definition of done (chaque idée)

- [ ] Section de test verte en isolation, puis `npm test` complet vert (11 maillons, `smoke: OK`).
- [ ] `aft_inspect` propre sur les fichiers touchés (pas de nouvelle erreur/avertissement).
- [ ] Cases de l'idée cochées + bloc « Livrée » au format de `PLAN_ACTION.md`.
- [ ] Commit explicite (fichiers nommés, jamais `-a` ; les `.wav`/artefacts untracked restent).