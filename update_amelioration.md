# Améliorations Canyon Run — suivi

Idées validées (2026-12-08). Chaque idée est codée, testée, puis marquée ✅ avec la preuve de test.

| # | Idée | Catégorie | Statut | Test / preuve |
|---|------|---------|--------|---------------|
| 1 | Score de drift + combo (bonus NOS en fin de course) | Gameplay | ✅ fait | tests/improvements.mjs : score accumulé, combo ×3, points conservés, nosBonus plafonné à 2 |
| 2 | Near-miss : frôler un obstacle donne un bonus | Gameplay | ✅ fait | tests/improvements.mjs : cercle/boîte frôlés détectés, contact = pas un near-miss, cooldown par obstacle |
| 3 | Draft / slipstream en MP (drag réduit derrière une voiture) | Gameplay | ✅ fait | tests/improvements.mjs : aspiration active à 150 u devant, rien si trop près/loin/derrière/figé ; drag ×0.55 mesuré |
| 4 | Modificateur d'événement par manche (biome event) | Gameplay | ✅ fait | tests/improvements.mjs : seed 0 neutre, déterministe, 6 événements sur 200 seeds, mouillé réduit le grip |
| 5 | Ghost du record personnel en solo | Fun | ✅ fait | tests/improvements.mjs : pose interpolée (arc le plus court), premier écrit, temps pire refusé, reload JSON |
| 6 | Zoom caméra dynamique à la vitesse | Game feel | ✅ fait | tests/improvements.mjs : repos ≈ 1.000, pleins phares 0.880, retour au repos |
| 7 | Screen-shake au turbo/départ + flash GO | Game feel | ✅ fait | tests/improvements.mjs : shake plafonné 24, kick faible ignoré, extinction ~0.96 s, snapTo efface |
| 8 | Particules de vitesse (streaks + poussière hors-piste) | Game feel | ✅ fait | tests/improvements.mjs : streaks à grande vitesse, expiration au ralentie, poussière hors-piste finie et expirée |
| 9 | Aiguille RPM avec overshoot (spring) + vibration redline | Game feel | ✅ fait | tests/improvements.mjs : overshoot mesuré (8326 > 7600), stabilisation, pas de NaN/divergence |
| 10 | Transitions de phase animées (fondu/wipe ~250 ms) | Game feel | ✅ fait | tests/improvements.mjs : opaque → 50 % → transparent, durée nulle = pas de fondu, monotone |
| 11 | Bruit de moteur calé sur le régime | Game feel | ✅ fait | src/engineaudio.js (synthèse Web Audio : pitch = rpm/30 Hz) ; smoke navigateur sans erreur JS, course à 285 km/h |
| 12 | Réving sur place avant le GO (accélération moteur sans avancer) | Gameplay | ✅ fait | tests/improvements.mjs : montée monotone → plafond 7900, retour ralenti, frein inerte ; capture : aiguille au rouge pendant « En garde », voiture figée à 0 km/h |

## Journal des avancés

### 2026-12-08 — les 10 idées livrées d'un coup

Nouveaux modules : `src/driftscore.js` (idées 1+2), `src/events.js` (idée 4), `src/draft.js`
(idée 3), `src/ghost.js` (idée 5), `src/speedfx.js` (idée 8). Câblage dans `main.js`,
`car.js` (mods de manche + dragMult du draft), `camera.js` (zoom vitesse + shake),
`collision.js` (`nearMissHits`, cercles et boîtes orientées), `speedometer.js` (spring
+ redline jitter), `nos.js` (`addCharges`), `utils.js` (`fadeAlpha`).

Preuve : `node tests/improvements.mjs` — 67 assertions, tout vert ; suite complète
(`npm test`) verte ; smoke navigateur Playwright (port 8199) sans aucune erreur JS,
course jouable à 349 km/h.

### 2026-12-08 — bruit moteur + réving sur place (idées 11+12)

Nouveau module `src/engineaudio.js` : synthèse Web Audio zéro dépendance (scie +
sous-octave carrée → lowpass, pitch calé sur rpm/30 Hz), déverrouillé au premier
geste utilisateur ; `CountdownRevs` (pur, testable) fait monter le régime tant que
la pédale est enfoncée avant le GO — son + aiguille (`rpmOverride` du compte-tours)
sans toucher à la physique : la voiture reste figée sur la grille. Silence propre
hors phases countdown/racing.

Preuve : 6 nouvelles assertions dans tests/improvements.mjs (montée monotone,
plafond 7900, retour au ralenti, frein inerte, no-op headless) ; suite complète
verte ; smoke navigateur sans erreur JS, capture montrant l'aiguille au rouge
pendant le compte à rebours avec la voiture à 0 km/h.

## Son moteur en échantillon WAV varié de vitesse (inspiré de TMRh20/TMRpcm) — ✅ fait (2026-12-08)

TMRpcm lit des WAV mono depuis une carte SD en variant la vitesse de lecture
(pitch+tempo ensemble). Transposé en Web Audio : `tools/gen_engine_wav.py`
génère `assets/engine_loop.wav` (mono 16 bits @ 22050 Hz, 24 cycles de
combustion calés sur 2000 tr/min → boucle seamless sans click ; noyau
harmonique sin(kφ)/k^1.3 + rafales de bruit de combustion à decay exponentiel,
seed fixe = reproductible). `EngineAudio.loadSample()` fetch/décode une fois et
joue le sample en boucle avec `playbackRate = rpm / ENGINE_BASE_RPM` — c'est
cette vitesse de lecture qui EST le régime ; il passe par le même filtre/gain que
la synthèse, conservée en renfort de graves. WAV manquant ou échec de décode →
dégradation gracieuse vers la synthèse seule.

Preuve : suite tests/improvements.mjs complète verte (no-op headless inclus) ;
smoke navigateur port 8199 sans erreur JS, échantillon chargé et varié en course.

Retonage après écoute utilisateur (« trop aigu, assourdi, ralentir un peu ») — ✅ fait :
`ENGINE_PITCH = 0.6` rétone sample ET oscillateurs d'un même facteur (≈5 demi-tons
sous le réel ; c'est LE knob de hauteur, une seule constante) ; plafond du passe-bas
relevé 6000→11000 Hz avec coefficients plus hauts (l'assourdissement venait du
filtre trop fermé, pas de la hauteur) ; compresseur explicite doux (-14 dB / ratio
3.5 / knee 18) au lieu des défauts Web Audio (ratio 12 qui écrasait le dynamisme).
Suites vertes + smoke navigateur sans erreur JS.