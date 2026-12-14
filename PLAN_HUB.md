# Plan hub — menu graphique principal (10 idées)

> Créé le 2026-12-14, à la suite de `PLAN_MENU.md` (M1..M10 livrés sauf M7/M8, reprises ici en H6/H7).
> Périmètre : tous les menus — titre/hub, choix de mode, options, bouton permanent, retour unifié,
> records, aide, retours visuels/sonores. Pas de HUD de course, pas de monde, pas de physique.
> Contraintes permanentes : canvas pur (aucun DOM cliquable — clics/taps par coordonnées),
> identité 8-bit canyon (fond sombre `#06080c`/`#0a0c10`, ambre `#f5a623`, gris `#8fa3bf`/`#cfd6e6`,
> Courier New), la logique testable vit dans des modules purs sous `src/` (`main.js` n'exporte rien),
> le focus clavier iOS reste dans le geste utilisateur (mémoire #676), la manette est pollée en tête
> de `frameBody` (mémoire #497), un tap = exactement un pas pour la navigation (mémoire #618).

## État des lieux (ancres vérifiées)

- Titre = « appuie sur une touche » : `introGesture`/`dismissIntro`/`drawIntroScreen` (`src/main.js`),
  phase `'intro'` sautée par `input.pressed.size > 0` (n'importe quelle touche).
- Options = modal clavier uniquement (`SettingsMenu`, `src/settings.js` : items musique/moteur/
  tremblement/flashs/reset, ← → valeurs, ↑ ↓ lignes) ; ouvert par `O` en garage/circuit et depuis la
  pause ; le handler clic global (`src/main.js`, branche `settingsOpen`) **avale le clic sans zone
  tactile** — sur téléphone les options sont inaccessibles.
- Multijoueur : `net.connect(...)` tiré au chargement de la page (`tryConnect` dans `src/main.js`) —
  pas de choix de mode, pas de statut de connexion visible, pas de retry.
- Pause : `Pause` + `PauseMenu` purs (`src/pause.js`), rendu `drawPauseMenu` (`src/main.js`) —
  navigation clavier/manette seulement, aucun clic.
- Retour : `src/navstack.js` (classe `NavStack` pure, brouillon M7 non commité) existe mais n'est
  câblé nulle part ; le back garage/circuit/pause reste ad-hoc (contracts `'back'`/`'confirm'`).
- Indices : texte figé « ENTRÉE »/« Échap » partout (pause, options, circuit, garage, intro) —
  la manette traduit via `mapGamepad` (`src/input.js`) mais aucun indicateur de_device.
- Records : `RecordsStore` (`src/records.js` : `get`/`record`/`recordForVehicle`/`bestForVehicle`,
  clés `circuitKey`, helpers `fmtTime`/`fmtDelta`/`starRow`) + `GhostStore` (`src/ghost.js`) —
  affichés seulement en fin de manche solo et au tableau ; aucune écran « RECORDS ».
- Aide/contrôles : éparpillée (hints bas d'écran, README) — aucun écran centralisé.
- Feedback : toasts screen-space livrés (M10, `src/toasts.js`) ; aucun survol souris, aucun son
  d'interface, pas de transition d'overlay (le fondu de phase `FADE_MS` couvre les changements de phase).

## Ordre d'implémentation (chaque idée = un commit explicite, fichiers nommés, jamais `-a`)

1. **H6** — retour unifié + pile d'overlays (fondation structurelle, spec M7, `src/navstack.js` brouillon).
2. **H3+H4** — options 100 % graphiques + sections (refonte `src/settings.js`, zones clic/tap).
3. **H9** — écran RECORDS (helpers purs `src/records.js` + écran câblé sur la pile).
4. **H10** — écran AIDE/CONTRÔLES (nouveau module pur `src/help.js` + écran).
5. **H1** — vrai menu principal (hub) : JOUER SOLO / MULTIJOUER / OPTIONS / RECORDS / AIDE
   (`src/hub.js` pur + `src/main.js`), remplace « appuie sur une touche », déblocage audio + focus iOS.
6. **H2** — choix explicite du mode + connexion lazy (retire `tryConnect` au chargement, statut
   connexion/réessai/retour dans le garage mp, `net.close()` pour le retour au titre).
7. **H5** — bouton menu permanent (☰) garage/circuit/course/tableau + menu global contextuel.
8. **H7** — indices qui suivent l'appareil (spec M8 : `lastDevice` + `hintFor` purs dans `src/input.js`).
9. **H8** — retours visuels/sonores : survol, état pressé, blips d'interface, transition d'overlay.

---

## H1 — Vrai menu principal (hub)

**But** : remplacer « appuie sur une touche » par un hub cliquable : JOUER SOLO, MULTIJOUER,
OPTIONS, RECORDS, AIDE — souris/tactile + flèches/Entrée + manette (D-pad déjà mappé vers ↑↓).

- [x] Fichiers : nouveau `src/hub.js` (classe pure `HubMenu` : items à id/action, curseur, `move(±1)`
  en boucle, `activate()` → id ; `hubItems(mode)`), `src/main.js` (rendu par-dessus le key art
  existant `drawIntroScreen`, zones de clic/tap partagées dessin↔hit-test comme `scoreButtons`,
  câblage activation), `tests/improvements.mjs` (section hub).
- [x] Étapes : la phase `'intro'` garde le key art + titre, la ligne « APPUIE SUR UNE TOUCHE » est
  remplacée par la liste du hub ; première interaction = `engineAudio.unlock()` + thème (inchangé),
  les interactions suivantes naviguent (↑↓/taper une ligne = curseur, Entrée/A/clic = activer) ;
  JOUER SOLO → garage solo, MULTIJOUER → garage mp (connexion gérée par H2), OPTIONS → pile options,
  RECORDS → pile records (H9), AIDE → pile aide (H10) ; la sortie du hub conserve le fondu de phase.
- [x] Critère : zéro dépendance clavier pour tout le parcours (souris, tactile, manette) ; le focus
  `mobileKbd` du nom reste dans le geste de tap (SOLO/MULTIJOUER vers garage) ; `input.pressed`
  ne saute plus le hub d'une touche quelconque.
- [x] Test : `tests/improvements.mjs` — curseur/move/boucle, activate → ids exacts, hit-test des
  lignes (clic dedans/dehors), première interaction ≠ activation directe.

> **Livrée.** `src/hub.js` (nouveau module pur) : données pures `HUB_ITEMS` — ids `solo`/`mp`/
> `options`/`records`/`help`, libellés JOUER SOLO / MULTIJOUER / OPTIONS / RECORDS / AIDE (id = contrat
> d'activation, `main.js` mappe id → transition) ; `hubItems(mode)` — COPIES défensives (muter la liste
> ne touche jamais `HUB_ITEMS`), curseur initial sur SOLO, ou sur MULTIJOUER quand le mode est déjà 'mp'
> (contrat module : revenir au titre en mp garde le contexte) ; classe pure `HubMenu` — `move(±1)` EN
> BOUCLE (le dernier item passe au premier et inversement), `setCursor` borné par modulo, `activate()` →
> id exact sous le curseur (null si liste vide) ; `hubZones(w, h)` — géométrie PURE partagée dessin↔hit-
> test (même convention que `settingsZones`) : liste ancrée en BAS de l'écran (l'ancienne place d'« APPUIE
> SUR UNE TOUCHE »), sous le bloc titre+tagline, hauteur de ligne/interligne compressées proportionnellement
> sur les écrans courts (paysage téléphone) ; `hubGesture({canUnlock, ready})` — règle du premier geste :
> tant que le thème peut démarrer il est CONSOMMÉ par `engineAudio.unlock()` + `titleMusic.start()` (le
> titre reste une beat de plus), une fois prêt — ou si le thème ne peut jamais jouer — le geste navigue.
> `src/main.js` : `hub`/`hubReady` câblés au niveau du titre ; `introGesture()` applique `hubGesture`
> (l'unlock reste dans le geste utilisateur) ; `hubActivate(id)` — SOLO/MP passent par `dismissIntro()`
> (même sortie : garage + fondu de phase + `mobileKbd.focus()` DANS le geste de tap, critère iOS),
> OPTIONS/RECORDS/AIDE ouvrent via la pile H6 (`openSettings`/`openRecords`/`openHelp`) ; `hubClick(cx, cy)`
> — la ligne cliquée reçoit le curseur puis s'active (tap = sélection directe, zéro clavier), hors lignes =
> rien, zones partagées avec le rendu (`hubZones`) donc dessin et hit-test ne peuvent pas diverger ;
> `hubUpdate(input)` — ↑↓ (W/S) déplacent le curseur en boucle, Entrée active, manette via `wasPressed`
> (D-pad → ↑↓, A → Entrée, contexte menu) ; la branche intro n'a plus « any key skips » ;
> `drawIntroScreen` rend la liste sur le key art (marqueur ▸ ambré + halo sur la ligne focus, mêmes zones).
> `tests/improvements.mjs` : section H1 (24 assertions — ids/ordre/libellés, hubItems curseurs solo/mp +
> copie défensive, HubMenu boucle dans les deux sens + setCursor modulo + activate id exact + liste vide
> null, zones 5 lignes alignées sur les items + clic au centre + coins = -1 + liste sous le titre dans le
> bas de l'écran, 4 géométries 1920×1080 / 844×390 / 390×844 / 568×320, geste consumé / navigue / déjà
> prêt). Suite complète verte ; parcours navigateur manuel différé au test conjoint de fin de chantier
> (comme H6/H3+H4/H9/H10).

## H2 — Choix explicite du mode + connexion lazy

**But** : plus de connexion automatique au chargement ; le hub offre solo/multijoueur avec un
statut de connexion visible (connexion… / connecté / échec + réessayer ou retour).

- [ ] Fichiers : `src/main.js` (retire `tryConnect()` au chargement ; `startMultiplayer()` à
  l'activation MULTIJOUER), `src/net.js` (`close()` propre : ws.close + reset état + handlers),
  `src/garage.js` (bandeau statut mp : CONNECTATION…/CONNECTÉ/ÉCHEC + boutons RÉESSAYER/RETOUR),
  `tests/improvements.mjs` (statut) — le flux ws complet reste couvert par `tests/multiplayer.mjs`.
- [ ] Étapes : MULTIJOUER → `mode='mp'`, garage, `net.connect(nom)` déclenché ici ; pendant la
  connexion le garage affiche « CONNEXION… » (les envois sont déjà mis en file par `Net.send`) ;
  `open` → statut connecté (déjà câblé : lobby/family) ; `error`/`close` avant lobby → « ÉCHEC —
  RÉESSAYER / RETOUR » (retour = hub, solo conservé) ; en course, une coupure existante reste
  « retour solo » + toast.
- [ ] Critère : charger la page ne touche plus le réseau ; échec de connexion jamais bloquant
  (toujours un chemin de sortie) ; le nom confirmé part toujours en `{t:'name'}`.
- [ ] Test : statut pur dérivé (états net) + câblage garage (bandeau) ; `tests/multiplayer.mjs` vert.

## H3 — Options 100 % graphiques

**But** : chaque ligne cliquable/tappable — volumes par boutons −/+ (et glisser optionnel),
« Réinitialiser » et « Retour » en vrais boutons ; le clavier/la manette restent un bonus.

- [x] Fichiers : `src/settings.js` (`handleClick(x, y, w, h)` → action `'adjust'`/`'back'`/`'reset'`/
  `'sample'` avec zones géométriques partagées dessin↔hit-test ; getters de zones exportés purs),
  `src/main.js` (la branche `settingsOpen` du handler clic route vers `settingsMenu.handleClick`
  au lieu d'avaler), `tests/improvements.mjs`.
- [x] Étapes : zones par ligne (−/+ valeur, ligne = échantillon), boutons du pied (RÉINITIALISER,
  RETOUR) ; taps sur mobile inclus (le handler `touchstart` existant mappe déjà en `click`) ;
  `update(input)` clavier inchangé (bonus) ; applications live (`applySettings`) conservées.
- [x] Critère : parcours complet options possible sans clavier ; aucun clic avalé ; tap = un pas.
- [x] Test : hit-test par zone (dedans/dehors, chaque bouton), actions retournées exactes.

## H4 — Options par sections

**But** : regrouper les réglages en sections AUDIO / VISUEL / JEU pour rester lisible quand les
options s'ajoutent (fantôme, minimap, aides de conduite…).

- [x] Fichiers : `src/settings.js` (sections portées par les items existants : musique+moteur →
  AUDIO, tremblement+flashs → VISUEL, reset → JEU ; onglets purs `sectionOf(item)`, curseur par
  section, `move` borné à la section), `src/main.js` (onglets cliquables + rendu), tests.
- [x] Étapes : rangée d'onglets en haut (cliquable/tappable, curseur ambré), lignes de la section
  courante en dessous ; ↑ ↓ bornent dans la section, ← → restent valeurs ; la navigation clavier
  garde le travers global via les onglets (← → sur la rangée d'onglets change de section ? non —
  clavier : ↑↓ lignes, sections atteintes par clic/tap sur l'onglet ou par Tab ? **tranché : les
  onglets se naviguent au clavier avec Q/D ou en touchant l'onglet ; le clavier conserve ↑↓ pour
  les lignes de la section courante**).
- [x] Critère : chaque item reste atteignable au clavier ET au clic ; persistance inchangée ;
  réinitialisation traverse toutes les sections.
- [x] Test : `sectionOf` pur, move borné par section, hit-test des onglets, curseur restauré à la réouverture.

> **Livrée (H3+H4, même commit).** `src/settings.js` réécrit : sections pures `SETTINGS_SECTIONS`
> (AUDIO : volume musique + moteur · VISUEL : tremblement + flashs · JEU : réinitialiser) + helper pur
> `sectionOf(key)` ; zones de hit-test pures `settingsZones(w, h, sectionIdx)` — panneau, onglets
> indexés, une ligne par réglage (`labelRect` cliquable = échantillon, −/+, piste pleine hauteur,
> valeur), gros bouton RÉINITIALISER (JEU seulement) et RETOUR — source unique dessin↔tap.
> Classe `SettingsMenu` : curseur PAR SECTION (`cursors[]`, restauré au retour sur un onglet),
> `move(±1)` borné à la section (plus d'enveloppe, H4), onglets cycliques `setSection`/`nextSection`,
> `rows()` de la section courante (l'action sans %), `update(input)` — ↑↓ lignes + ←→ valeurs
> (répétition M2 conservée), Q/D onglets (front `wasPressed` seul, #618), Entrée contextuelle M9
> (reset / sample / back), Échap → `'back'` ; `handleClick(x, y, w, h)` route le pointeur :
> onglet → `{type:'section'}`, −/+ → `{type:'adjust'}`, tap piste → `{type:'set'}` (ratio → valeur),
> label/valeur d'un volume → `{type:'sample'}`, RÉINITIALISER → `{type:'reset'}`, RETOUR →
> `{type:'back'}` — les lignes action ne portent AUCUNE zone fantôme (un tap dans le vide d'une
> ligne ne déclenche rien) et les zones sont recalculées par section. `src/main.js` :
> `drawSettingsOverlay` redessiné sur ces zones (onglets cliquables + curseur ambré, lignes
> −/piste/valeur, pieds de boutons contextuels) ; la branche clic `settingsOpen` n'avale plus le
> clic — elle route vers `settingsMenu.handleClick` et applique en live (`applySettings` pour
> adjust/set, `playItemSample` pour sample, `resetValues` pour reset, `setSection` pour un onglet,
> pop de la pile pour back). `tests/improvements.mjs` : section H3/H4 (38 assertions — sections,
> zones, curseur par section, bornes, cycles, hit-test par zone dedans/dehors, actions exactes) +
> anciens tests portés (idée 2 : move borné + rows par section ; M2 : maintien ↓ borné à la
> section ; M9 : rows par section + Entrée contextuelle par section). Suite complète verte ;
> parcours navigateur manuel différé au test conjoint de fin de chantier (comme H6).

## H5 — Bouton menu permanent (☰) + menu global contextuel

**But** : une icône dans un coin de chaque écran (garage, circuit, pause, course, tableau) ouvre le
même menu global : options, retour au titre, abandonner la manche (contexte course) — aujourd'hui
`O` n'existe qu'en garage/circuit et la pause n'existe qu'en course.

- [ ] Fichiers : nouveau helper pur de géométrie `menuButtonRect(w, h)` (coin, taille tactile ≥ 44 px)
  dans un module partagé (`src/hub.js` ou `src/menuui.js`), rendu + hit-test dans `src/main.js`
  (branches garage/circuit/racing/scoring du handler clic et du draw), menu contextuel = items selon
  la phase (course : REPRENDRE/OPTIONS/ABANDONNER ; garage/circuit : OPTIONS/RETOUR AU TITRE ;
  tableau : OPTIONS), `src/net.js` (`close()` de H2) pour le retour au titre en mp.
- [ ] Étapes : ☰ en course (y compris tactile : les boutons de conduite restent sous le voile,
  le ☰ pause d'abord) ; le menu global s'ouvre via la pile (H6) ; RETOUR AU TITRE : solo → hub,
  mp → `net.close()` puis hub ; en course le ☰ ouvre la pause existante (menu = la pause).
- [ ] Critère : aucune collision avec les zones existantes (minimap course, pill GARAGE tactile,
  barre d'action garage) — géométrie vérifiée par test ; le ☰ n'avale jamais un clic de gameplay.
- [ ] Test : `menuButtonRect` pur (bornes viewport, ≥ 44 px), hit-test par phase, pas de chevauchement
  avec les zones déclarées.

## H6 — Retour unifié + pile d'overlays (reprise de M7)

**But** : Échap/B recule toujours d'un niveau, jamais de cul-de-sac ; les overlays s'empilent et se
dé-empilent proprement ; options ouverte depuis la pause revient en pause avec le même curseur.

- [x] Fichiers : `src/navstack.js` (brouillon déjà écrit — classe pure `NavStack` : push/pop/depth,
  snapshots de focus), `src/main.js` (pile réelle des overlays : options/records/aide/menu global ;
  Échap/B = pop prioritaire avant les contracts `'back'` des modules), `src/garage.js` (Échap
  picker→roue si aucun filtre/query), `tests/improvements.mjs` (section pile).
- [x] Étapes : hiérarchie : hub → (garage picker → roue) ; circuit solo → garage ; mp : jamais
  reculer au-delà de l'état lobby/connexion ; options empilées sur pause/course/garage/hub, pop →
  écran précédent avec curseur restauré ; contracts `'back'`/`'confirm'` des modules purs conservés.
- [x] Critère : depuis options (ouverte depuis pause) Échap revient en pause avec le même curseur ;
  depuis le picker sans filtre Échap revient à la roue ; en mp on ne perd jamais lobby/connexion ;
  aucun écran sans issue.
- [x] Test : `tests/improvements.mjs` — NavStack pur (push/pop/depth/snapshots) + parcours cablé
  (vérification manuelle navigateur avec l'utilisateur en fin de chantier).

> **Livrée.** Module pur `src/navstack.js` : classe `NavStack` (`push(screen, focus)` / `pop()` →
> `{screen, focus}` / `replace` / `clear`, `depth` = items+1, `screen`, `isOpen(name)`, `isTop(name)`,
> snapshots de focus) + fonction pure `backTarget(nav)` → `'base'`|`'overlay'` — la pile décide qui
> rend la main, l'appelant applique. `src/input.js` : `mapGamepad(pad, context)` et
> `pollGamepad(getPads, context)` — contexte `'menu'` : B → `Escape` (retour générique) au lieu du
> clignotant ; `'race'` (défaut, compat) : B → `KeyV` inchangé ; A/RB → Enter/Space dans les deux.
> `src/garage.js` : `backToWheel()` — retour picker→roue posée (famille et liste conservées, pas de
> re-spin) ; Échap sans filtre sur le picker → contract `'back'` (le filtre passe d'abord : Échap avec
> query efface le filtre et reste au picker) ; en mp course en cours le garage reste affiché, Échap
> sans effet jusqu'à la fin de la manche. Câblage `src/main.js` : pile réelle — `openSettings()` pousse
> `{from: pause|phase}`, `closeSettings()` pop via `backTarget` ; la branche settings consomme le retour
> (`settingsMenu.update` → `'back'` → pop) avant tout autre contrat ; contexte manette propagé en tête
> de `frameBody` (`menuCtx = settingsOpen || pause.on || phase !== 'racing'`, mémoire #497) ; changement
> de phase sous modal → fermeture + `nav.clear()` (aucun overlay ne survit) ; dispatch garage
> `'back'` → `backToWheel()`. Curseurs : l'écran couvert n'est jamais réinitialisé à l'ouverture des
> options (le curseur pause survit donc tel quel), le curseur settings repart à chaque ouverture propre.
> Écarts assumés : (1) la pile ne porte encore que l'overlay options — records/aide/menu global
> s'y brancheront (H9/H10/H5) ; (2) la hiérarchie « hub → … » s'applique aux écrans de base actuels
> (intro/garage/circuit/pause/course/tableau), le hub arrivant en H1 ; (3) `pop()` rend le snapshot
> `{screen, focus}` mais la restauration effective passe par la non-réinitialisation des écrans
> couverts — le focus capturé reste disponible pour les écrans à venir. Tests : section H6 dans
> `tests/improvements.mjs` (NavStack pur, contexte mapGamepad/pollGamepad, parcours garage
> tirage→picker→retour→re-pick, filtres, garde mp) — verte ; parcours navigateur manuel différé
> au test conjoint de fin de chantier.

## H7 — Indices qui suivent l'appareil (reprise de M8)

**But** : le joueur manette voit les bons glyphes (A/B/X/Y) au lieu de « ENTRÉE »/« Échap ».

- [ ] Fichiers : `src/input.js` (`lastDevice` 'key'|'gp' mis à jour à chaque front — touche physique
  ou bouton gamepad actif ; helper pur `hintFor(device, action)`), toutes les rangées d'indices
  (`src/main.js` : hub, pause, options, circuit, tableau ; `src/garage.js` : barre d'action).
- [ ] Étapes : mapping gamepad : A=valider/Entrée, B=retour/Échap, Y=options, X=aléatoire,
  D-pad=↑↓←→ ; les textes clavier existants deviennent la variante 'key' ; bascule immédiate au
  prochain input de l'autre appareil ; le tactile affiche les libellés gestuels (tap/glisser).
- [ ] Critère : chaque indice affiche la touche effective de l'appareil courant ; aucun indice
  « clavier seul » quand la manette a la main.
- [ ] Test : `tests/improvements.mjs` — `hintFor` pur par appareil, front de bascule key↔gp,
  tests `mapGamepad` existants verts.

## H8 — Retours visuels et sonores des menus

**But** : survol souris (surlignage ambré), état pressé, petit clic d'interface, transition
animée à l'ouverture des sous-menus — le hub et les overlays se sentent « jouables à la souris ».

- [ ] Fichiers : `src/engineaudio.js` (blips `uiMove`/`uiClick` courts synthétisés hors master,
  no-op si `dead`, non routés par le volume moteur), `src/main.js` (suivi `mousemove` → hover des
  items/onglets/boutons, état pressé bref au clic, fondu d'ouverture des overlays ~150 ms en
  réutilisant le motif `fadeAlpha`), `src/hub.js`/`src/settings.js` (zone hover dans le hit-test).
- [ ] Étapes : hover = fond ambré discret + curseur ; pressé = éclaircissement d'une frame ;
  blip à la navigation (move) et à la validation (click) — jamais en boucle ; transitions :
  ouverture d'overlay en fondu, fermeture immédiate (réactivité).
- [ ] Critère : zéro son en dehors des gestures utilisateur (politique autoplay respectée) ;
  le hover ne change jamais la logique d'activation ; pas de régression audio existant.
- [ ] Test : helpers purs de hover (item sous le pointeur) + blips headless (no-op si `dead`).

## H9 — Écran RECORDS

**But** : un vrai écran depuis le hub : meilleurs temps par circuit × voiture (`RecordsStore`,
clés `circuitKey`, ★) et marqueur fantôme (`GhostStore`) — le hub devient un vrai centre.

- [x] Fichiers : `src/records.js` (helper pur `recordsRows(store)` : lignes triées meilleures
  d'abord, libellé lisible du circuit dérivé de la clé, short voiture, 👻 si fantôme présent),
  `src/main.js` (écran RECORDS câblé sur la pile : liste scrollable au curseur, RETOUR),
  `tests/improvements.mjs`.
- [x] Étapes : entrées du store → lignes `[rang] circuit · voiture · temps · date` ; clé parseée
  en libellé lisible (sinon clé brute, jamais de crash) ; scroll borné à l'écran ; curseur ↑↓ +
  clic sur une ligne = rien (lecture seule) ; RETOUR vers le hub.
- [x] Critère : store vide → message « aucun record » ; aucune régression du store existant ;
  lecture seule (pas d'écriture depuis cet écran).
- [x] Test : `recordsRows` pur (tri, libellés, 👻, store vide/corrompu).

> **Livrée.** `src/records.js` : helper pur `recordsRows(store, ghosts, vehicleShort)` — lignes
> `#{rang} circuit · voiture · temps · date 👻` triées meilleur temps d'abord, rangs 1..n, purge
> corruptions (temps NaN/chaîne non numérique, entrée nulle, section vide → ligne ignorée ; date
> manquante → « — », nom manquant → « Pilot »), `ghosts.get(circuitPart)` → 👻 ; short voiture par
> RÉSOLVEUR INJECTÉ (le module reste pur, jamais d'import de `vehicles.js`/sprites — #691), défaut :
> l'id brut. Helper pur `circuitKeyLabel(key)` : « classic » → libellé classique ; clé config à 5
> segments parsée → `circuitLabel(config)` ; toute autre forme (seed/coupe corrompus) → clé brute,
> jamais de crash. `src/main.js` : état `recordsOpen`/`recordsList`/`recordsCursor` empilé sur la
> pile H6 (`nav.push('records')`, `closeRecords` ne pop que si records AU SOMMET, purge au changement
> de phase) ; géométrie pure partagée dessin↔tap `recordsLayout(w, h)` (panneau ambré, fenêtre de
> lignes suivant le curseur bornée à l'écran, indicateur de position, bouton RETOUR même composant
> que les options) ; `drawRecordsOverlay` lecture seule (store vide → « AUCUN RECORD ENCORE ») ;
> clic/tap : seul RETOUR répond, une ligne clicée = rien ; clavier : ↑↓ curseur borné, Échap/P/B
> pop. Entrée PROVISOIRE : `KeyL` depuis garage/picker (même fenêtre que les options) jusqu'au hub
> H1 — « depuis le hub » arrivera avec le hub. `tests/improvements.mjs` : section H9 (25 assertions
> — store vide/null, libellés classic/config/corrompus, tri+rangs, résolveur injecté/défaut, 👻
> présent/absent, lecture seule store non muté, corruptions). Suite complète verte ; parcours
> navigateur manuel différé au test conjoint de fin de chantier (comme H6/H3+H4).

## H10 — Écran AIDE / CONTRÔLES

**But** : toutes les touches et gestes en un endroit (X/C/V lumières, F NOS, R respawn, G garage,
Échap pause…) avec leurs équivalents tactiles/manette.

- [x] Fichiers : nouveau `src/help.js` (données pures `HELP_GROUPS` : action / clavier / tactile /
  manette, groupées CONDUITE, COURSE, MENU), `src/main.js` (écran AIDE câblé sur la pile, scroll
  si long, RETOUR), `tests/improvements.mjs`.
- [x] Étapes : tableau 4 colonnes lisible sur phone (colonnes repliées en blocs par groupe si
  largeur < seuil) ; données unique source des hints de H7 ? **non — H7 reste dans `input.js`,
  `help.js` documente l'ensemble** ; RETOUR vers le hub.
- [x] Critère : chaque contrôle du jeu y figure (référence : README + hints existants) ; lecture seule.
- [x] Test : `HELP_GROUPS` pur (chaque contrôle attendu présent, 4 colonnes non vides).

> **Livrée.** `src/help.js` (nouveau module pur) : données pures `HELP_GROUPS` — CONDUITE (8
> contrôles), COURSE (6), MENU (11), 4 colonnes action / clavier / tactile / manette ('—' = non
> applicable sur cet appareil), source du tableau des contrôles du README (H7 reste dans `input.js`,
> `help.js` documente l'ensemble) ; helpers purs `helpFlatRows` (en-têtes de groupe entrelacés),
> `helpMaxScroll` (borné, jamais négatif), `helpLayout(w,h)` (géométrie partagée dessin↔tap : police
> qui scale avec h, étroit = w < 640 → 4 colonnes repliées en un bloc par ligne (cols null), sinon 4
> colonnes dans le panneau, liste, RETOUR sous les lignes, lignes visibles). `src/main.js` : état
> `helpOpen`/`helpScroll` empilé sur la pile H6 (`nav.push('help', {from: phase})`, `closeHelp` ne pop
> que si AIDE AU SOMMET, purge au changement de phase comme options/records) ; `drawHelpOverlay`
> lecture seule (en-têtes ambrés + trait séparateur, 4 colonnes en large / bloc replié en étroit,
> RETOUR même composant que les options) ; défilement : ↑↓ clavier, glisser tactile via `touch.listRect`
> (dy par ligne, borné par `helpScrollMax`) ; clic : seul RETOUR répond ; entrée `KeyH` depuis
> garage/picker (même fenêtre provisoire que O/L, jusqu'au hub H1) ; B (manette menu) = retour via la
> pile ; `settingsOpen || recordsOpen || helpOpen` gèle la mise à jour de phase. `tests/improvements.mjs` :
> section H10 (35 assertions — groupes/ordre, 4 colonnes non vides, contrôles attendus par groupe,
> lignes aplatie + en-têtes, scroll borné, layout large (4 colonnes dans le panneau, RETOUR sous les
> lignes), layout étroit (cols null, RETOUR dans le panneau)). Suite complète verte ; parcours
> navigateur manuel différé au test conjoint de fin de chantier (comme H6/H3+H4/H9).

---

## Definition of done (chaque idée)

- [ ] Section de test verte en isolation, puis `npm test` complet vert (11 maillons, `smoke: OK`).
- [ ] `aft_inspect` propre sur les fichiers touchés (pas de nouvelle erreur/avertissement).
- [ ] Cases de l'idée cochées + bloc « Livrée » au format de `PLAN_MENU.md`.
- [ ] Commit explicite (fichiers nommés, jamais `-a` ; les `.wav`/artefacts untracked restent).
- [ ] Parcours navigateur vérifié (clics par coordonnées, Playwright) avant de cocher la case
  « parcours manuel » — l'utilisateur valide le ressenti sur son vrai appareil en fin de chantier.