# Plan d'action — 10 idées UI/gameplay

Contexte : les 10 améliorations ont été acceptées. L'idée 10 (crash juice : hit-stop +
shake sinusoïdal) est **déjà livrée** (commit 7a993a2). Les idées 1 à 9 restent à coder.
Règle : on avance étape par étape, on code tout le plan sans redemander d'approbation par
item (mémoire #495). Un commit par idée une fois les tests verts.

## État des lieux (ancres vérifiées dans le code)

- `src/main.js` : machine à phases `intro → garage → circuit → countdown → racing → ending →
  scoring`. Branche course = `update`/`draw` du `racing`. Clock rAF séparé du `now` serveur.
- `src/input.js` : `Input` tient un `Set held` alimenté par keydown/keyup ; `wasPressed(code)`,
  `isDown(code)`. Clavier seul. Touch = `src/touch.js` (boutons virtuels).
- `src/camera.js` : déjà réécrit (trauma + sinusoïdes), API `shakeAmt` conservée.
- `src/gameState.js` : suit les checkpoints pour le respawn crash (`crash()`, respawn au
  dernier point passed). C'est la même mécanique que l'idée 6.
- `src/world.js` : `buildCenterline` → `{pts, cum, total}` ; `pointAt(cl, s)`,
  `placeOnTrack`, `trackInfoAt(cl, sections, x, y)` → `{dist, s, section}` ; `makeObstacles`
  place les obstacles ; `respawnAt(x,y)` renvoie la pose du dernier checkpoint ;
  `CHECKPOINT_GAP = 1200`.
- `src/car.js` : `respawnAt(pose{x,y,angle})`, `slip` (angle de glisse, rad), `rearWheels()`
  → `[{x,y}×2]`, `flashHeadlights(d)`, `applyKnock`.
- `src/records.js` : `RecordsStore` indexé par `circuitKey` uniquement (pas par voiture).
- `src/garage.js` : `confirmUntil` + countdown + ✓ par joueur **déjà présents** (idée 4).
- `src/nos.js` : 2 charges, `activate()`, `exhausted`. `src/engineaudio.js` : moteur seul.
- Tests : `tests/improvements.mjs` (motif : `import { X } from '../src/x.js'` + assertions
  `if (!c) { console.error('FAIL: ...'); process.exitCode = 1; }`). npm scripts :
  `test:improvements`, `test:features`, `test:playability`, `test:multiplayer`, `test:smoke`.

## Ordre d'implémentation (indépendance d'abord, un fichier principal à la fois)

1. **Idée 8 — Gamepad** (isolé, `input.js` seul) — gain rapide.
2. **Idée 1 — Pause (Escape/P)** — machine à phases `main.js`.
3. **Idée 2 — Settings** — nouveau module + `main.js` + `garage.js`.
4. **Idée 6 — Respawn manuel au checkpoint** (+3 s) — branche course `main.js` + `car/world`.
5. **Idée 3 — Minimap + flèche de retour** — nouveau module HUD + `world.js` (`cl`).
6. **Idée 5 — Meilleur temps par voiture** — `records.js` + `garage.js` + ligne d'arrivée.
7. **Idée 7 — Canettes NOS sur la piste** — `world.js` (`makeObstacles`) + ramassage `main.js`.
8. **Idée 9 — Audio adaptatif drift** — `engineaudio.js` + `main.js` (`car.slip`, NOS, compte à rebours).
9. **Idée 4 — Lobby MP confirmation** — vérifier/étendre `garage.js` (déjà en place).

---

## Idée 8 — Support manette (gamepad)

**But** : poll la Gamepad API dans `Input`. Stick gauche = direction, triggers = gaz/frein,
bumpers = NOS/turbo, boutons façade = clignotants/phares. Tout mappe sur les mêmes codes,
le reste du jeu (touch inclus) est inchangé.

- [x] Fichier : `src/input.js` (+ câblage `src/main.js`, tests `tests/improvements.mjs`).
- [x] Étapes : `pollGamepad()` appelé en tête de `frameBody` (avant toute lecture d'input) ;
  `navigator.getGamepads()` ; `mapGamepad` pur (testable) mappe axes/boutons vers les `code`
  existants — stick gauche X→steer analogique, RT−LT→throttle analogique, LB(4)→`KeyF` (NOS),
  RB(5)→`Space` (turbo), X(2)→`KeyX`, B(1)→`KeyV`, Y(3)→`KeyC`, A(0)→`Enter`, D-pad→flèches.
  Injecté via le même `held` Set + front `wasPressed` (edge dédupliqué, `isDown` continu).
- [x] Critère : section gamepad de `tests/improvements.mjs` avec faux gamepad injecté
  (`getPads` injectable) ; un appui bumper remonte `wasPressed('KeyF')` une seule fois, pas de
  répétition tant que maintenu ; `readDrive` fusionne manette+clavier (repli numérique intact).
- [x] Test : `npm test` vert (chaîne complète, `smoke: OK`).

> **Livrée.** `mapGamepad` est pur (aucun effet de bord → testable directly). API publique
> `held`/`wasPressed`/`isDown`/`readDrive` conservée → main.js, touch.js et tous les
> consommateurs inchangés. `pollGamepad` est injectable (`getPads` par défaut =
> `navigator.getGamepads`). Headless-safe (garde `typeof window`). NOS = `KeyF` (mémoire #498),
> pas `KeyN` (coquille du plan corrigée).

## Idée 1 — Menu pause (Escape / P)

**But** : la machine à phases n'a aucune pause. Solo : figer la sim + overlay
« Reprendre / Garage / Records ». MP : la sim est server-authoritative → « pause » = offre
d'abandonner la manche (KeyG existe déjà mais est invisible).

- [x] Fichiers : `src/pause.js` (nouvelle classe `Pause` — machine à états pure, testable),
  `src/main.js` (gates + overlay + reset).
- [x] Étapes : hook `input.wasPressed('Escape')`/`KeyP` dans `frameBody` pendant `racing` ;
  gate `pause.steps` sur les branches racing/touch ; overlay sur la scène gelée ; MP : offre
  d'abandon via KeyG en pause. Pas de chirurgie horloge : `dt` déjà clampé à 0.05 dans `frame()`.
- [x] Critère : en pause, la sim ne bouge plus (position voiture figée, snapshots MP non publiés)
  mais l'horloge UI/camera continue ; `Escape` reprise sans saut de temps.
- [x] Test : `tests/improvements.mjs` — section pause (hold/resume/abandon/guard/reset).

> **Livrée.** Choix de design : un booléen `paused` porté par la classe `Pause` (`src/pause.js`),
> pas une nouvelle `phase === 'paused'` — une phase dédiée re-déclencherait le flash GO à la
> reprise. Anti-fuite système : `pause.guard(phase)` tourne every-frame et relâche la pause dès
> que la phase quitte `'racing'` (toGarage/switchWorld couverts sans reset explicite) ;
> `pause.reset()` en plus au `startRace`. MP : pause = gel local, les snapshots de position et le
> chrono cessent d'être publiés (le serveur garde la dernière position) ; le classement se fait à
> l'ordre d'arrivée → pas d'exploit du chrono gelé. KeyG en pause = abandon (solo → garage,
> MP → `{t:'quit'}`). Moteur mis au silence pendant la pause (`engineAudio.silence()`).

## Idée 2 — Écran de settings

**But** : rien n'existe. Volumes (titleMusic, engineSounds), shake 0–100 %, réduction du flash
(exigence accessibilité game-feel, WCAG 2.3.1). Persistance localStorage. Atteignable depuis
garage ET menu pause.

- [x] Fichiers : nouveau `src/settings.js` (load/save localStorage + valeurs par défaut) ;
  `src/main.js` (phase/overlay settings + application shake/flash/volume) ; `src/garage.js`
  (entrée menu) ; brancher `camera.shake`/flash sur le multiplicateur.
- [x] Étapes : module settings ; overlay navigable (monter/descendre/choisir) ; appliquer
  `shakeScale` au trauma caméra, `flashScale` aux flashs, volumes aux AudioNodes.
- [x] Critère : shake à 0 % = plus desecousse ; persiste après rechargement ; accessible garage+pause.
- [x] Test : `tests/improvements.mjs` — section settings (round-trip localStorage, shakeScale appliqué).

> **Livrée.** Store `SettingsStore` plat (pourcentages 0–100, clé `canyon.settings.v1`, stockage
> injectable — `null` en test headless), JSON + clamp, JSON corrompu → défauts, save à chaque set.
> Modèle pur `SettingsMenu` (curseur, ←/→ = ±10 %, Échap/Entrée → fermeture, `rows()` pour le
> rendu) — testable sans canvas, même motif que `Pause`/`mapGamepad`. `settingsOpen` est un
> booléen, pas une phase : la machine à phases reste intacte ; le modal ne vit que depuis
> garage/circuit ou une pause en course (garde au changement de phase), il intercepte les clics
> (rien ne passe dessous) et prend la main sur la frame (pas d'autre update de phase ce tour-ci).
> `applySettings()` au démarrage et à chaque fermeture : `camera.setShakeScale` (scale le kick,
> 0 % = plus de shake + résiduel effacé aussitôt), `engineAudio.setVolume` /
> `titleMusic.setVolume` (0–100 % → volumeScale), `flashScale` scale le flash GO (WCAG 2.3.1).
> Entrée : `KeyO` (libre), annoncé dans le hint du garage ; depuis la pause, le modal s'ouvre
> sans relever la pause (sim toujours gelée à la fermeture). Manette : le menu consomme le même
> front `wasPressed` (A = Entrée ferme). 32 vérifications vertes + suite complète `smoke: OK`.

## Idée 6 — Respawn manuel au dernier checkpoint (+3 s)

**But** : on peut rester bloqué dans l'herbe/l'eau sans crasher (le splash ne part que si deux
opposites sont immergés), sans sortie. Une touche en course → retour au dernier checkpoint avec
pénalité de temps (+3 s). `gameState` suit déjà les checkpoints pour le respawn crash.

- [x] Fichiers : `src/main.js` (touche + pénalité), `src/gameState.js` (lastCheckpoint),
  `src/car.js`/`src/world.js` (`respawnAt` existants).
- [x] Étapes : touche (ex. KeyR) pendant `racing` → `world.respawnAt` dernier checkpoint →
  `car.respawnAt(pose)` → ajouter +3 s au chrono (pénalité), petit feedback (popup « +3 s »).
- [x] Critère : respawn au dernier checkpoint passed (jamais plus loin) ; chrono += 3 s.
- [x] Test : `tests/improvements.mjs` — section respawn manuel.

> **Livrée.** `GameState.manualRespawn(world)` — méthode pure sur l'état de jeu (même motif que
> `Pause`/`SettingsMenu`) : hors PLAYING → null (en crash, respawn auto après délai ; à l'arrivée,
> R = rejouer) ; sinon `world.respawnAt(car.x, car.y)` (déjà existant : dernier checkpoint franchi
> en valeur d'arc, jamais au-delà ; avant le premier → point de spawn), pose appliquée via
> `car.respawnAt`, +`MANUAL_RESPAWN_PENALTY` (3 s) au chrono, pose retournée pour le feedback.
> `world.checkpoints` exposé par les deux builders (valeurs d'arc triées) — la surface que consomme
> `respawnAt` devient testable. Câblage : `KeyR` dans la branche course, gardé par
> `state === PLAYING` (FINISHED/circuit consomment la clé ailleurs), popup « +3 s CHECKPOINT » à la
> pose, hint HUD garage mis à jour. Tests : 17 vérifications vertes (pénalité, gardes par état,
> monde sans respawnAt, pose + chrono, double appui, checkpoints triés, intégration vrai monde
> seed 0 — retour au dernier checkpoint jamais au-delà, avant le premier → spawn) + suite complète
> `smoke: OK`.

## Idée 3 — Minimap + flèche de retour

**But** : le circuit est un random-walk qui tourne à chaque segment (mémoire #125) et le HUD
n'imprime que le nom de section → on peut se perdre. Minimap écran depuis le centreline
(`pointAt`/`buildCenterline`) : joueur + rivaux (`remotes`) + zones d'eau ; off-piste, flèche
vers le prochain checkpoint (`CHECKPOINT_GAP` existe).

- [x] Fichiers : nouveau `src/minimap.js` (ou section HUD dans `main.js`) ; lire `world.cl`.
- [x] Étapes : projeter `cl.pts` en espace écran (scale/offset) ; dessiner piste, joueur,
  rivaux, eau ; si `trackInfoAt(...).dist` > seuil, flèche vers prochain checkpoint.
- [x] Critère : la minimap reflète la forme réelle du circuit ; flèche visible off-piste.
- [x] Test : `tests/improvements.mjs` — section minimap (projection depuis `cl`, flèche off-piste).

> **Livrée.** Nouveau module `src/minimap.js` : surface pure testable sans canvas (même motif que
> `Pause`/`SettingsMenu`/`mapGamepad`) — `minimapBox` (carré coin haut droit, ≤ 170 px, borné à
> 24 % de l'écran sur petits écrans, plancher 60 px), `fitProjection` (bbox de `cl.pts` → échelle
> uniforme x=y : la forme du circuit n'est pas déformée, bbox centrée dans le panneau),
> `nextCheckpointS` (première valeur d'arc strictement devant ; après le dernier la piste boucle →
> `cps[0]` ; liste vide → null), `arrowFor` (null dans la piste / sans checkpoints ; sinon
> `{ from: voiture, to: pointAt(cl, cpS) }` — les checkpoints sont des valeurs d'arc, converties en
> pose avant projection). `drawMinimap` ne peint que ce que les pures décident : panneau sombre
> translucide + liseré ambre (identité HUD), eau (`world.water`, clippée au panneau), piste =
> polyline complète du centreline, rivaux en points à leur couleur de lobby (`remotes.sampleAt`,
> API réelle vérifiée), joueur ambre cerclé de noir, flèche `#f5a623` avec tête hors piste.
> Choix : hors-piste réutilise `isOffTrack(info)` (même source de vérité que le HUD) plutôt qu'un
> seuil `dist` dupliqué. Câblage `main.js` : après `drawHUD`, dans la branche course uniquement
> (jamais garage/circuit/ending/scoring), désactivé en mode tactile (pill GARAGE haut droite +
> boutons à l'écran). Tests : 18 vérifications vertes (boîte, projection, 5 sémantiques de cible,
> flèche dans/hors piste, intégration monde réel, peinture ctx mock) + suite complète `smoke: OK`.

## Idée 5 — Meilleur temps par voiture

**But** : `RecordsStore` est indexé par circuit seulement (`circuitKey`). Ajouter une clé
circuit+voiture et l'afficher au garage (« meilleur temps avec cette voiture sur ce circuit »)
et à la ligne d'arrivée : vrai critère de choix de voiture au-delà des barres de stats.

- [x] Fichiers : `src/records.js` (clé `circuitKey + vehicleId`), `src/garage.js` (affichage),
  `src/main.js` (ligne d'arrivée + sauvegarde).
- [x] Étapes : étendre le schéma de stockage (rétro-compat avec l'ancienne clé circuit-seule) ;
  sauvegarder le temps à l'arrivée avec la voiture ; afficher au garage + finish.
- [x] Critère : un temps enregistré par (circuit, voiture) ; affiché au garage pour la voiture
  sélectionnée ; ancien record circuit-seul conservé/migré.
- [x] Test : `tests/improvements.mjs` — section records par voiture.

> **Livrée.** Clé additive `vehicleKey(circuit, vehicleId)` = `circuit::voiture` dans le même
> `RecordsStore` (aucune collision avec les clés circuit-seules) : `recordForVehicle` réutilise
> `record()` (même sémantique — remplace seulement si meilleur, nom ≤ 16, caps),
> `bestForVehicle` renvoie l'entrée ou `null`. Rétro-compat par additivité : les listes
> circuit-seul (ancien format) restent intactes, aucune migration nécessaire ; `MAX_CIRCUITS`
> compte désormais toutes les clés. Câblage `main.js` : à l'arrivée solo,
> `finishVehicleId = garage.selected.id` + écriture `recordForVehicle(circuitKey(soloConfig), …)` ;
> `garage.bestFor` lit le meilleur temps de la voiture sélectionnée sur le dernier circuit couru
> (`circuitKey(null)` → `'classic'`, label `circuitLabel` → « Circuit classique »), vidé en MP
> (records côté serveur) ; écran d'arrivée : `drawSoloRecords` gagne un paramètre `vehBest` —
> ligne ambre « MEILLEUR TEMPS · CETTE VOITURE » et panneau recalé à la hauteur réellement
> dessinée (star/rows/vehBest). Tests : 9 vérifications vertes (isolation par voiture,
> remplacement conditionnel, listes circuit-seul intactes, `null` sans temps, forme de clé,
> persistance au rebuild du store) + suite complète `smoke: OK`.

## Idée 7 — Canettes NOS sur la piste

**But** : le NOS ne vient que du score (solo) et des 2 charges de base. Ajouter un type de
ramassage dans `makeObstacles` : canettes sur les lignes droites, +1 charge, popup « +FRÔLÉ »-style.
Donne une raison de prendre des lignes risquées et nourrit la boucle drift → NOS → ramassage.

- [x] Fichiers : `src/world.js` (`makeObstacles` : type pickup canette), `src/main.js`
  (détection ramassage + `car.nos` +1 charge + popup), `src/nos.js` si besoin d'un `addCharge`.
- [x] Étapes : poser des canettes le long du centreline (offset varié) ; collision joueur →
  +1 charge (plafond ?), popup, disparaît ; reset au début de manche.
- [x] Critère : une canette ramassée donne +1 charge NOS ; popup affiché ; reset par manche.
- [x] Test : `tests/improvements.mjs` — section pickups NOS.

> **Livrée.** `makePickups(cl, sections, rnd)` dans `src/world.js` — stream RNG séparé
> (`mulberry32(seed ^ 0x51ab77bd)`, comme le décor) pour ne pas déranger la disposition
> obstacles/déco : 4 canettes en section OPEN (fractions 0.12/0.4/0.68/0.9 de
> `[open.from+350, open.to−150]`, décalages `lerp(0.35,1)` du centre, côté alterné) + 2 en
> approche arrivée (`finishS−195`, `finishS−90` — slalom : la prendre = la croiser). Garde
> `maxOff = width/2 − r − 6` : toujours sur la chaussée. Classique : 3 canettes posées à la
> main (deux en OPEN, une au slalom 7125 entre les cônes). `drawPickups` : corps rouge +
> bande ambre (identité du jeu) + reflet métal, dessinée sous les voitures ; `taken` →
> disparaît. `pickupsHit(pickups, car)` dans `src/collision.js` — pur (aucun effet de bord) :
> cercles de collision du véhicule vs canettes non prises, renvoie les indices ; jamais
> croisé avec `getHitObstacle`/`nearMissHits`. Câblage `src/main.js` (branche course, bloc
> frôlé) : par hit → `taken = true`, `car.nos.addCharges(1)` (`addCharges` existait déjà —
> bonus idée 1, sans plafond), popup « +1 NOS » à la position de la canette. Reset par
> manche : le monde est reconstruit à chaque countdown MP / confirm solo → canettes neuves,
> aucune ligne de reset à écrire. `src/nos.js` inchangé. Tests : 11 vérifications vertes
> (3 classique, 6 générées seed 7/42, projection indépendante → toutes dans la largeur de
> section, déterminisme même seed, reset monde neuf, `pickupsHit` pur — hit/loin/déjà prise,
> voiture réelle posée sur la canette → exactement 1 hit) + suite complète `smoke: OK`.

## Idée 9 — Audio adaptatif piloté par le drift

**But** : `engineSounds` couvre le moteur, mais rien ne sonne le drift (`driftFX` est purement
visuel), le NOS, ou le compte à rebours (juste le RPM moteur). Trois sons : crissement de pneus
piloté par `car.slip` (la variable existe, mémoire #336), un whoosh à `nos.activate()`, et des
bips synchronisés sur les chiffres du compte à rebours.

- [x] Fichiers : `src/engineaudio.js` (tire squeal, nos whoosh, countdown bips), `src/main.js`
  (pilotage depuis `car.slip`, `nos.activate`, chiffres countdown).
- [x] Étapes : ajouter les voix audio ; module d'audio drift ; brancher slip → volume squeal ;
  événement NOS → whoosh ; digit countdown → bip.
- [x] Critère : slip élevé = crissement ; NOS = whoosh ; countdown = bips par digit.
- [x] Test : `tests/improvements.mjs` — section audio drift (voix créées, volumes pilotés).

> **Livrée.** Trois couches par-dessus le moteur dans `src/engineaudio.js`. Surface pure
d'abord : `squealGain(slip, speedFrac)` — seuil dur `SQUEAL_SLIP` (0.06 rad), au-dessus
dose = `(ratio de glisse)^1.3 × vitesse`, coupée sous 16 % de la pointe (petite dose ≠ mur
sonique) ; `beepHz(digit)` — 520 Hz pour 3-2-1, 1240 Hz pour le GO. `MAX_SLIP` importé de
`car.js` (déjà exporté, aucun cycle). À l'unlock le crissement est la chaîne créée en
PREMIER : bruit blanc en boucle (2 s) → bandpass → gain propre connecté DIRECTEMENT à la
destination (bypass du master) : audible même moteur coupé ; le buffer est partagé avec le
whoosh. `setSqueal(slip, speedFrac)` par frame : gain = dose × `SQUEAL_MIX` (0.22),
fréquence du bandpass 700 + 900·v + 800·glisse — le pneu qui décroche change de voix.
`nosWhoosh()` : one-shot bruit → passe-bas 2400→300 Hz, enveloppe 0.45 s, décalé de 60 ms
pour ne pas écraser le craquement du relais. `countdownBeep(digit)` : oscillateur jetable
(sine 0.12 s ; GO = square 0.3 s + pitch ×1.5), disconnect à `onended` — rien ne fuit.
`silence()` coupe aussi le crissement (il vit hors du master). Toutes les méthodes : no-op
sans device, jamais de crash. Câblage `src/main.js` : `lastCountdownDigit` — bip à chaque
chiffre nouveau du décompte (`Math.ceil` identique au panneau d'affichage → son calé sur le
chiffre), re-set à l'entrée de phase ; bip aigu au GO sur la transition vers racing (solo et
MP) ; `nosWhoosh()` côté à côté du shake dans la branche `car.nos.activate()` ;
`setSqueal(car.slip, |v|/topSpeed)` chaque frame après `driftFX.update` (`topU` hoisté, partagé
avec les streaks). Tests : 20 vérifications vertes (dose de crissement — seuil, vitesse
nulle, saturation, signe, monotonie, coupe ; bips — même ton/GO plus aigu ; headless no-op ;
voix — source en boucle démarrée à unlock, → destination, silencieuse par défaut ;
`setSqueal` — gain/plafond/droit ; `silence` éteint le crissement ; whoosh one-shot ; un
oscillateur par bip) avec mock AudioContext + stub `fetch` (déterministe, aucun réseau)
+ suite complète `smoke: OK`.

## Idée 4 — Lobby MP : état de confirmation

**But** : chaque joueur confirme sa voiture indépendamment dans la fenêtre de 50 s
(`CONFIRM_WINDOW_MS`, mémoire #330), mais rien ne montre *qui* a confirmé ni le temps restant.
**Constat prep** : `garage.js` a déjà `confirmUntil` + countdown dans la barre d'action + ✓ par
joueur dans les chips → peut-être à vérifier/étendre plutôt que créer.

- [x] Fichiers : `src/garage.js` (vérifier `confirmUntil`, countdown, ✓), `server/room.js`
  (diffuser `confirmUntil` + état confirmations) si manquant.
- [x] Étapes : vérifier que le client affiche la liste confirmée + le temps restant ; sinon
  étendre la diffusion serveur et l'affichage client.
- [x] Critère : le lobby montre qui a confirmé et le countdown ; cohérent serveur/client.
- [x] Test : `tests/improvements.mjs` / `tests/multiplayer.mjs` — lobby confirmation state.

> **Livrée.** Constat prep confirmé : le client avait déjà tout, le serveur était le seul
désaccordé. `garage.js` dessine le ✓ par joueur dans les chips depuis `p.ready` (entrée du
broadcast serveur), la barre d'action affiche le countdown `confirmUntil` + l'état
CONFIRMÉ ✓ (EN ATTENTE…) / VALIDER MA VOITURE, et les trois chemins de sélection (clavier
`garage.js`, drag tactile, tap `main.js`) posent déjà `localReady = false` — le commentaire
de `main.js` dit littéralement « new selection: my 'ready' is stale ». Seul `case 'vehicle'`
de `server/room.js` gardait `ready` vrai après un changement de voiture : le chip ✓ restait
affiché à tout le monde pour une voiture jamais confirmée, et le démarrage anticipé « tout
le monde a confirmé » comptait cette confirmation périmée. Correctif chirurgical : si le pick
change vraiment (`picked !== p.vehicleId`), `ready` retombe à `false` — le broadcast suit la
vérité du client, et `setLobby` sait déjà le propager (`if (me && !me.ready) this.localReady
= false`). Re-sender le même id = no-op (pas de reset parasite). Tests : 5 vérifications dans
`tests/multiplayer.mjs`, insérées entre le ready flow existant et le `start` — changement de
pick après ready (nouvelle voiture visible dans le lobby + ✓ tombe côté broadcast +
`confirmUntil` toujours visible), re-pick de l'ancienne voiture ne ré-arme pas ready,
re-confirmation ré-arme ready ; les 45 checks MP préexistants (Carol sans ready, reset des
ready flags par manche, countdown, scoreboard) restent verts en isolation comme dans la suite
complète `npm test` (11 maillons, `smoke: OK`).

---

## Definition of done (chaque idée)

1. Code écrit, cohérent avec le style existant (canvas pur, identité 8-bit canyon, accent
   amber #f5a623 — mémoire #54).
2. `aft_inspect` : 0 erreur.
3. Section de test ajoutée dans `tests/improvements.mjs` (ou fichier adapté) + suite complète verte.
4. Commit de la idée (fichiers édités uniquement ; exclure les `.wav` modifiés par l'utilisateur
   et les chemins untracked — mémoires #342/#484).
5. Pas d'attente d'approbation entre les idées : enchaîner jusqu'à la fin du plan.
