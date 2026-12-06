# 🏁 POWER DRIFT

**Drift racer 2D vue de dessus — JavaScript vanilla, zéro dépendance, jusqu'à 15 joueurs en ligne.**

[![MIT License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![No dependencies](https://img.shields.io/badge/dependencies-zero-brightgreen)](package.json)
[![Node](https://img.shields.io/badge/node-%E2%89%A5%2018-339933)](server.js)
[![JavaScript](https://img.shields.io/badge/JS-vanilla%20ES%20modules-f7df1e?logo=javascript&logoColor=000)](src/)

![Power Drift — drift, nitro, canyon](docs/screens/title.png)

Lâchez les roues à haute vitesse et soutenez le glisse dans un canyon généré
procéduralement : une section **ouverte**, un **tunnel** sombre et étroit, et un
**pont** au-dessus de l'eau. Chaque voiture est dessinée à la main en vue de
dessus, chaque route pousse d'une graine — et chaque manche multijoueur est une
seule course partagée : même compte à rebours, même circuit, même tableau
d'arrivée. **Ici, personne ne gagne seul.**

## Caractéristiques

- 🎡 **Tirage équitable** — avant chaque manche, une roue tire au sort l'une des
  cinq classes de vitesse (Éco → Sportives → GT → Supers → Hypercars) et seules
  les voitures de cette classe sont sélectionnables. En multijoueur, **toute la
  salle tourne la même classe** : impossible d'acheter sa victoire avec une
  hypercar contre des citadines. Le sortillage est partagé, la gloire aussi.
- 🚗 **267 voitures** — sprites photoréalistes en vue de dessus générés voiture
  par voiture (pipeline ComfyUI), chacune avec ses propres statistiques de
  vitesse / accélération / adhérence : de la AE86 à la McLaren F1, Bugatti Veyron
  compris.
- 💨 **Un modèle de drift qui se sent** — physique par angle de glisse : le
  avant reste directionnel pendant que l'arrière décroche au-delà de la limite
  d'adhérence ; le contre-braquage fait revenir la voiture. Les traces brûlent
  la route, la fumée roule sous les pneus, et un long drift *coûte de
  l'élan* — la vitesse est la monnaie de la maîtrise.
- 🔥 **NOS & turbo rattrapage** — deux injections nitro par manche (boost
  violent, direction verrouillée : gardez-les pour les lignes droites), plus un
  turbo de chasse qui ne s'arme que quand un rival est devant vous et se coupe
  dès que les capots sont alignés. **Rattrapez, collez, dépassez.**
- 🎲 **Circuits procéduraux** — chaque piste est une marche aléatoire à
  courbure bornée (toujours pilotable, sans auto-intersection). En multijoueur,
  un joueur désigné devient **maître du circuit** de la manche : biome, graine +
  longueur, densité de décoration et difficulté sous un minuteur de 30 secondes —
  à l'expiration, tout est tiré au sort. Les autres voient les choix en direct
  sous un compte à rebours synchronisé. **Chaque manche appartient à quelqu'un.**
- 👥 **Multijoueur jusqu'à 15 joueurs** — une salle partagée en WebSocket :
  lobby, compte à rebours damier synchronisé, ~15 snapshots de position par
  seconde relayés et interpolés côté client, bourrades qui se propagent via le
  serveur, voitures solides qui ne se chevauchent jamais. Quand tout le monde a
  terminé, un 3-2-1 synchronisé clôt la manche avec un tableau d'arrivée par
  manche et des totaux cumulés ; la manche suivante tire une nouvelle classe du
  pool (celle jouée est éliminée) et une nouvelle graine de circuit. **Le score
  se construit ensemble, manche après manche.**
- 🏆 **Records de circuit** — les temps de course sont conservés par circuit ;
  soyez le premier affiché ou restez à jamais dans l'anonymat.
- 📱 **Contrôles tactiles** — touches virtuelles pour téléphones et tablettes,
  même couche d'entrée que le clavier, HUD compact semi-transparent en mode
  mobile.
- 🕹️ **Ni moteur, ni framework, ni build** — formes plates et sprites générés
  dessinés sur un HTML Canvas, physique arcade, serveur WebSocket RFC 6455
  écrit à la main. `npm install` est littéralement un no-op.
- ✅ **Testé** — suite de régression avec pilote virtuel : 300 graines générées
  validées pilotables, des pistes tenues sans crash par une IA, et des tests e2e
  multijoueur couvrant lobby → compte à rebours → course → tableau d'arrivée,
  plus drift, bourrade, solidité et physique de l'eau.

## Le garage & le tirage équitable

Choisissez votre voiture avant chaque manche. Une roulette tire d'abord la
classe de vitesse de la manche ; ensuite filtrez par pays ou cherchez dans le
catalogue, prévisualisez les stats en direct, validez — en multijoueur le
garage sert aussi de lobby, avec le nom et le choix de chacun à l'écran, plus
l'URL exacte à partager. **Le lobby vous donne même l'adresse à envoyer à vos
amis : copiez-collez, c'est tout.**

![Tirage équitable — une classe par manche](docs/screens/fairness.png)

![Lobby multijoueur — chaque joueur valide sa voiture, URL de partage en bas](docs/screens/lobby.png)

## En piste

Entrez dans un virage rapide et l'arrière part : l'angle de glisse grandit avec
l'excès d'adhérence demandée, les traces et la fumée suivent, le contre-braquage
rattrape. Quittez la route et vous s'enfoncez dans l'herbe ou dans l'eau ;
touchez un obstacle et vous réapparaissez au dernier point de contrôle — le chrono
ne s'arrête jamais pour vos erreurs. **La piste ne pardonne pas, mais elle
relance toujours.**

![Drift — traces au sol, fumée, 307 km/h](docs/screens/drift.png)

![HUD de course — compteur, tachymètre, position sur les rivaux](docs/screens/race.png)

## Lancement

Le jeu utilise des modules ES, il doit donc être servi en HTTP (ouvrir
`index.html` via `file://` ne fonctionne pas). Il n'y a **aucune dépendance** —
un minuscule serveur statique Node sans dépendance est inclus :

```bash
./launch.sh        # démarrage rapide : lance le serveur et ouvre le navigateur
                   # (fermez la fenêtre pour arrêter ; ./launch.sh stop en secours)
npm run dev        # ou simplement : node server.js
# Au démarrage, le serveur demande quelle interface réseau utiliser :
# choisissez une ligne (1 = toutes, 2 = localhost, ou un nom/IP) — Entrée reprend le dernier choix.
node server.js --host local        # non-interactif : localhost uniquement
node server.js --host eno1         # ou un nom d'interface, une IPv4, ou "all"
HOST=192.168.1.42 node server.js   # ou via la variable d'environnement HOST
# puis ouvrez http://localhost:8123  (PORT=3000 npm run dev pour changer de port)
```

Alternative avec n'importe quel serveur statique que vous avez déjà : `npx serve .`
(fonctionne en solo ; le multijoueur exige le `server.js` avec WebSocket).

## Multijoueur (jusqu'à 15 joueurs)

Le `server.js` inclus sert le jeu **et** héberge une salle partagée sur le même
port. Pour jouer entre amis :

1. Lancez le serveur normalement (`./launch.sh` ou `node server.js`) — au
   démarrage choisissez l'interface à binder (Entrée = dernier choix, ou toutes
   les interfaces). Le serveur affiche l'URL à partager.
2. Partagez votre adresse : `http://localhost:8123` marche pour vous ; les
   joueurs du même réseau utilisent votre IP LAN, par ex.
   `http://192.168.1.42:8123`. **L'écran du garage affiche l'URL exacte à
   partager** — plus besoin de rien chercher.
3. Tout le monde atterrit dans le garage (lobby) avec son nom et son choix de
   voiture. Chaque joueur appuie sur `ENTRÉE` pour **valider sa propre voiture**
   — la fenêtre de confirmation est individuelle : chacun prend son temps, le
   serveur attend tout le monde (ou laisse passer 50 s). Quand la dernière
   validation tombe, la sélection du circuit s'ouvre : un joueur désigné choisit
   biome, graine et difficulté sous 30 s synchronisées. Puis le serveur lance un
   **compte à rebours damier de 5 secondes partagé par tous** — c'est le point de
   synchronisation : tout le monde est placé sur la grille derrière la ligne, et
   le vert s'allume au même instant pour chacun.
4. Les positions sont relayées en ~15 snapshots/seconde via le serveur et
   interpolées côté client ; votre position live (`POS k/n`) s'affiche dans le
   HUD. Quand tout le monde a terminé (ou abandonné), un 3-2-1 synchronisé clôt
   la manche avec le tableau d'arrivée, puis la salle revient au lobby : nouvelle
   classe tirée du pool, nouvelle graine de circuit, grille fraîche.

La largeur de la route grandit avec le nombre de joueurs connectés (+9 % par
joueur en plus, plafonnée) pour que 15 voitures puissent s'aligner côte à côte.
Si le WebSocket est inaccessible (par ex. serveur statique seul), le jeu reste
silencieusement en mode solo et continue de réessayer.

## Commandes

| Touche | Action |
| ------ | ------ |
| `W` / `Haut` | accélérer |
| `S` / `Bas` | freiner / reculer — les feux stop s'allument tant que tenu |
| `A`, `D` ou `Gauche`, `Droite` | diriger |
| `Espace` (maintenu, en course) | turbo quand un rival est devant — se coupe capot contre capot |
| `F` | injection NOS — 2 par manche, boost bref et violent qui verrouille la direction (en ligne droite !) |
| `X` / `V` | clignotant gauche / droit |
| `C` | appel de phares |
| Contact arrière | bouscule le rival touché le long du vecteur de collision (multijoueur) |
| `R` ou `Espace` | retour au garage (après l'arrivée) |
| `G` | retour au garage (en course ; en MP vous quittez la manche seul) |
| `N` | nouvelle piste aléatoire (solo uniquement — en MP la piste est partagée) |
| `T` | piste classique faite main (solo uniquement) |

Sur écran tactile, une couche de touches virtuelles apparaît automatiquement. Dans
le **garage** : les flèches/WASD déplacent la sélection, la saisie filtre le
catalogue, un clic sur la carte des pays filtre par région, `R` tire une voiture
au sort, et `ENTRÉE` valide votre voiture (multijoueur) ou lance la course (solo).

## Règles

- Atteignez la ligne d'arrivée **damier** pour gagner — votre temps est affiché
  et enregistré par circuit.
- Toucher un obstacle (cône, baril, rocher, glissière) = accrochage : après une
  courte pause vous réapparaissez au dernier point de contrôle et le chrono continue.
- Quitter la route (herbe ou eau) ralentit fortement la voiture ; ce n'est pas un
  crash instantané.
- Le tunnel est étroit — un côté est bloqué par un rocher, utilisez l'autre moitié.
- Drifter coûte de la vitesse : chaque mètre de glisse évapore de l'élan à la
  sortie. Les tours propres sont les tours rapides ; les stylés ne sont stylés que ça.
- Percuter l'arrière d'une autre voiture la bouscule le long du vecteur de
  collision (la bourrade s'estompe en ~0,35 s) et ralentit légèrement le pousseur ;
  les contacts latéraux et de face ne font rien. Les courses solo n'ont pas de
  bourrades — il n'y a personne à pousser.
- Les voitures sont solides : impossible de se chevaucher, de traverser ou de
  passer au-dessus d'une autre voiture.

## Tests

```bash
npm test   # stress de pistes (300 graines) + pilote virtuel (40 pistes) + e2e multijoueur + turbo, bourrade, solidité & eau + sélection d'interface (unit + smoke)
```

## Structure du projet

```
index.html      Canvas + shell de page, charge src/main.js comme module ES
server.js       Serveur Node sans dépendance : fichiers statiques + la salle
                multijoueur. Au démarrage demande quelle interface binder
                (--host / HOST / --iface pour les lancements non-interactifs) ;
                affiche l'URL à partager.
package.json    Que des scripts — aucune dépendance
manifest.webmanifest, assets/icon-*   Icônes/manifeste PWA
docs/screens/   Captures d'écran du README (tools/shoot_readme.mjs)
src/
  main.js       Point d'entrée : canvas, boucle requestAnimationFrame, assemble
                monde + voiture + caméra + entrées + gameState
  world.js      Piste/monde depuis une ligne centrale : sections (OPEN -> TUNNEL
                -> BRIDGE -> FINISH), largeurs/couleurs, eau, décor, obstacles
  trackgen.js   PRNG à graine (mulberry32) + marche aléatoire à courbure bornée
                produisant les waypoints de la ligne centrale pour une graine
  circuitgen.js Génération au niveau circuit : biome, longueur, densité de décor
  circuitmenu.js L'écran de configuration du circuit de la manche (maître, 30 s)
  car.js        Physique arcade avec drift par angle de glisse : accélération,
                freinage, traînée, direction proportionnelle à la vitesse,
                ralentissement hors-piste ; dessine le sprite de voiture
  carSprites.js Sprites de carrosserie générés en vue de dessus (267 voitures)
  vehicles.js   Catalogue véhicules : stats physiques par voiture + métadonnées
  vehicleData.js Stats brutes des fiches techniques derrière le catalogue
  families.js   Les cinq classes de vitesse du tirage équitable
  input.js      État clavier (touches maintenues + déclenchement au front)
                et touches virtuelles, mappé en commandes {throttle, steer}
  touch.js      Contrôles virtuels à l'écran pour appareils tactiles
  camera.js     Logique de viewport : suivi lissé avec anticipation ; monde->écran
  collision.js  Voiture vs obstacles, hors-piste, contact avec l'eau
  gameState.js  États (compte à rebours / course / accrochage / arrivée), chrono,
                condition de victoire, respawn après crash, HUD et panneau de compte
  garage.js     Overlay de sélection de voiture pré-course ; sert aussi de lobby MP
  net.js        Client WebSocket fin pour la salle ; retombe en solo
  remotes.js    Voitures des autres joueurs : buffer de snapshots + interpolation
                ~120 ms derrière le temps réel, étiquettes de nom, péremption
  turbo.js      Logique du turbo de chasse : écart capot-à-capot sur la route
  nos.js         Charges NOS et règles d'activation
  bump.js       Bourrades arrière : contact nez-vs-queue, cooldown par paire
  solidity.js   Solidité voiture-voiture : éjection du chevauchement, stop d'approche
  driftfx.js    Particules de fumée + traces de pneus qui s'effacent (joueur local)
  speedometer.js Pod HUD compteur/tachymètre (partagé avec les touches tactiles)
  textures.js   Textures de route/sol procédurales
  effects.js    Particules d'éclaboussure et FX de crash
  utils.js      Helpers maths partagés (clamp/lerp, point le plus proche, collisions)
server/
  netif.js      Sélection d'interface : listing IPv4, résolution d'hôte, prompt
  wsserver.js   Serveur WebSocket RFC 6455 minimal (zéro dépendance)
  room.js       La salle : lobby -> compte à rebours -> course -> grâce -> fin ->
                tableau d'arrivée ; relaie snapshots et bourrades ; élargit la route
tests/          Suite de régression : stress de pistes, pilote virtuel, e2e MP,
                turbo de chasse, bourrade arrière, solidité, physique de l'eau, netif
tools/          Pipelines dev uniquement (inutiles au runtime) : bake ComfyUI des
                sprites (bake_car.py), audit/revue d'orientation
                (check_orientation.py, orient_review.py), générateurs de biomes et
                d'arrivée, captures README (shoot_readme.mjs)
```

### Comment circule une frame

1. `main.js` calcule `dt`, lit les entrées et appelle `car.update()` **seulement**
   dans l'état `playing`.
2. `collision.js` vérifie la voiture contre les obstacles (crash) ou la surface de
   la route (ralentissement hors-piste).
3. `gameState.update()` fait avancer le chrono, détecte le franchissement de la
   ligne d'arrivée (victoire), et après un délai de crash repositionne la voiture
   au dernier point de contrôle.
4. `camera.update()` glisse vers la voiture avec anticipation ; le rendu dessine
   ensuite monde -> voitures distantes -> voiture en espace caméra, puis enfin le
   HUD (ou l'overlay du garage) en espace écran.

### Déroulé multijoueur

1. Au chargement le client ouvre un WebSocket vers le même hôte/port (`?name=...`).
2. Le `Room` serveur place tout le monde dans un lobby ; chaque joueur choisit sa
   voiture et la valide avec `ENTRÉE` — **la confirmation est individuelle** : une
   fenêtre de 50 s s'ouvre à la première validation, chacun confirme son propre
   choix, et quand tous ont validé (ou que la fenêtre expire) le serveur lance la
   sélection du circuit. Un joueur désigné configure biome/graine/densité/
   difficulté sous un minuteur synchronisé de 30 s. Puis un **compte à rebours de
   5 secondes partagé** — un seul `setTimeout` côté serveur est le point de
   synchronisation, puis une unique diffusion `go` libère toutes les voitures en
   même temps.
3. Pendant la course chaque client envoie ~15 snapshots de position par seconde ;
   le serveur les relaie à tout le monde et les clients interpolent ~120 ms derrière
   le temps réel pour que le mouvement reste fluide.
4. Terminer (ou abandonner) est diffusé ; une période de grâce laisse les derniers
   traverser, puis `checkRoundEnd` clôt la manche avec le 3-2-1 synchronisé et le
   tableau d'arrivée, remet tout le monde au lobby avec un nouveau tirage de classe
   et une nouvelle graine de circuit.

## Contribuer

Les issues et pull requests sont les bienvenues — voir la structure ci-dessus pour
trouver le bon module, et lancez `npm test` avant de soumettre.

## Licence

Publié sous licence [MIT](LICENSE) — libre d'utilisation, de modification et de
redistribution.