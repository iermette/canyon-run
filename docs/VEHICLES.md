# Création des véhicules — pipeline ComfyUI

Guide de référence pour générer les sprites des **267 voitures** du jeu : **vue strictement du dessus**, **carrosserie seule (sans pneus)**, sur **fond vert chroma-key**, fidèle au modèle réel.

Le niveau de qualité cible est la référence **Mazda RX-7 FD** — `car_mazda-rx7-fd_00002_.png` (design + qualité parfaits). Tout le reste de ce doc vise à reproduire cette qualité.

---

## 0. Objectif & contrat du sprite

- **1 sprite par véhicule** = la **carrosserie seule**, vue **du dessus**, **sans roues**.
- Le jeu **composite** ensuite : `ombre` + **sprite carrosserie** + **roues procedurales** + **feux**.
- Les **pneus/roues ne sont PAS dans l'image** (elles sont dessinées par le jeu) → le prompt doit **exclure les roues**.
- Taille de sortie jeu : **256×128** (ratio ~2:1). Génération à **1024×512**, réduite au bake.

---

## 1. La référence qualité — Mazda RX-7 FD

📁 **VM** : `/home/tof/ComfyUI-Shared/output/car_mazda-rx7-fd_00002_.png` (1024×512, 2,5 Mo)

Ce qui la rend **parfaite** (le standard à reproduire pour chaque voiture) :

| Qualité | Description |
|---|---|
| **Vue parfaitement du dessus** | capot + toit + coffre + vitres visibles, zéro perspective, zéro angle |
| **Rendu photo-réaliste net** | peinture brillante, reflets studio doux, arêtes franches, vitres teintées réalistes |
| **Sans pneus** | carrosserie seule, aucun pneu/jante |
| **Fond vert uniforme** | chroma-key propre, pas de dégradé |
| **Centrée, entière** | la voiture entière avec des marges propres autour |

> ⚠️ **Leçon clé (piège historique)** : une première version de la recette forçait un style **« 8-bit / pixel-art plat »** et **interdisait** `3d render, shading, reflection` dans le prompt négatif → ça **tuait le rendu réaliste** et produisait des **vues de profil**. La Mazda est **l'inverse** : elle EST un rendu 3D réaliste. **La recette doit viser le photo-réalisme, jamais le 8-bit.**

---

## 2. Environnement ComfyUI

### Accès VM (SSH)
```
Host         : 192.168.0.90
Login        : tof
Mot de passe : 220180
```

### GPU
| GPU | VRAM | Rôle |
|---|---|---|
| RTX 3060 Ti 8 GB (`cuda:0`) | ~8 GB (souvent saturée) | **seul GPU utilisable** pour la génération |
| ~~Tesla P100 16 GB~~ (`cuda:1`) | — | **inutilisable** : une seconde instance ComfyUI n'arrive pas à y tourner (vérifié) — ne pas réessayer |

> La file de génération est **séquentielle** sur le seul 3060 Ti (~5-6 min/image H3). Pas de parallélisation GPU.

### Modèles image (dans `/home/tof/ComfyUI-Shared/models/`)
| Usage | Fichier |
|---|---|
| **H3** — UNET (haute qualité, 21 GB) | `diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors` |
| **H3** — CLIP (27 GB) | `text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors` |
| **H3** — VAE (1,1 GB) | `vae/minimax_h3_image_vae_fp16.safetensors` |
| Z-Image Turbo — UNET (rapide, itérations) | `diffusion_models/z_image_turbo_bf16.safetensors` |
| Z-Image Turbo — CLIP | `text_encoders/qwen_3_4b.safetensors` |
| Z-Image Turbo — VAE | `vae/ae.safetensors` |

### Instances / ports
- **8188** : localhost
- **8189** : proxy LAN (`comfyui-lan-proxy`) ← **le batch se connecte ici**

---

## 3. Le workflow (API)

Nœuds : `UNETLoader → CLIPLoader → VAELoader → CLIPTextEncode (pos/nég) → KSampler → VAEDecode → SaveImage`.

**Paramètres H3 :**
- **Sampler** : `euler` · **Scheduler** : `simple`
- **Steps** : `20` · **CFG** : `4` · **Seed** : aléatoire (varier pour les retouches)
- **Résolution** : `1024 × 512` (ratio 2:1, carrosserie)
- **weight_dtype** : `int8` (UNET/CLIP) · `fp16` (VAE)

---

## 4. La recette de prompt — les mots-clé qui marchent ⭐

La qualité Mazda vient de **5 blocs** dans le **prompt positif**, dans cet ordre. C'est le cœur du doc.

### ① La VUE — verrouille le strict dessus
```
Top-down aerial view, camera positioned directly above looking straight down at
the ground plane, full top surface of the car visible (hood, roof, rear deck).
```

### ② L'IDENTITÉ — marque + modèle + silhouette + détails distinctifs
```
A Mazda RX-7 (FD) from the 90s, rear-mid engine sport coupe, long low hood,
sharply creased body, pop-up headlights, twin white center stripes.
```

### ③ LA TEINTE — couleur caisse + toit (du catalogue `body`/`roof`/`stripe`)
```
The body is painted deep metallic blue with a darker blue roof.
```

### ④ LE STYLE — ici on vise LA MAZDA (photo-réaliste, PAS 8-bit)
```
High-detail photorealistic render, glossy metallic paint with realistic soft
studio highlights and subtle reflections, clean sharp edges, realistic dark
tinted glass for the windshield and side windows.
```

### ⑤ LE CADRE — centrage + fond vert + interdiction des roues
```
The car is seen from directly above, centered in frame, the entire car fits with
clean margins around it. NO wheels, NO tires, NO rims visible — only the body
seen from above. Isolated on a solid uniform bright green screen background,
even soft studio lighting, no harsh cast shadows, no ground, no other objects,
no text, no watermark.
```

### Prompt NÉGATIF (H3)
```
side view, profile, 3/4 view, perspective, tilted, wheels, tires, rims,
undercarriage, suspension, harsh shadow, ground, road, asphalt, text, watermark,
logo, brand, lowres, blurry, deformed, extra parts, missing parts,
white background, gradient background, clutter
```

### ✅ Règles d'or (les leçons qui comptent)
- **Vouloir** le photo-réalisme : `photorealistic, glossy, highlights, reflections, sharp edges`.
- **NE JAMAIS** interdire `3d render / shading / reflection` (c'était l'erreur 8-bit).
- **Répéter** « top-down / from directly above / looking straight down » — le dessus n'est fiable qu'avec plusieurs mentions.
- **« NO wheels / NO tires / NO rims »** dans le positif **ET** le négatif.
- **« solid uniform green screen background »** (pas « green background » seul — évite le dégradé non keyable).
- **Détails distinctifs du modèle réel** (silhouette, phares, aileron, bandes) = ce qui différencie une Mazda d'un autre coupé → c'est le levier de **fidélité**.
- Le catalogue `stripe` (`twin`/`side`) guide les bandes de racing ; le modèle ajoute parfois des détails réalistes (bandes blanches de la FD).

---

## 5. Personnalisation par voiture (catalogue `catalog.json`)

Chaque voiture de `catalog.json` (267) apporte :

| Champ | Usage dans le prompt |
|---|---|
| `maker` + `model` | identité — ex. « Mazda RX-7 (FD) » |
| `era` | « from the 90s » |
| `arch` | **silhouette** : `HY` hypercar · `SC` coupé sport · `MU` berline · `RR`/`RT` roadster · `CU` coupé · `HA`/`SD`/`SV`/`WA` |
| `body` | **couleur caisse** (hex) |
| `roof` | **couleur toit** (hex) |
| `stripe` | `twin` / `side` → bandes de racing |
| `handle` | stat de jeu (pas dans le prompt) |

> La **silhouette** (`arch`) + les **détails distinctifs** font la **fidélité** ; la **couleur** (`body`/`roof`/`stripe`) fait la **différenciation**.
> Répartition `arch` (267) : SC 73 · CU 59 · HY 46 · HA 41 · SD 24 · MU 12 · RR 6 · RT 3 · SV 2 · WA 1.

---

## 6. Post-traitement (bake) — `tools/bake_car.py`

Le PNG sortant (1024×512, fond vert) passe par le **bake officiel du dépôt** (dev-only, PIL+numpy ; le **runtime du jeu reste sans dépendance**) :

1. **Chroma-key** du vert → transparence (avec déspill des bords)
2. **Recadrage** sur la bbox de la carrosserie
3. **Flip** si le capo est à gauche (voir §7)
4. **Normalisation** à la taille du jeu (**256×128**, ratio ~2:1)
5. **Contrôle d'aspect** (voir §8)

Le jeu composite ensuite : **ombre + carrosserie (sprite) + roues procedurales + feux**.

---

## 7. Orientation — capo à droite

Le jeu attend le **capo à droite** (sens de conduite). La génération ne garantit pas l'orientation → détection :

- **`nose_dir.py`** : détecte avant (capo) vs arrière (poupe) → décide du flip.
- **Indice fiable** : les **feux rouges** = **arrière**. Feux rouges à droite → capo à gauche → **flip**.
- ⚠️ Le détecteur n'est **pas 100 % fiable** (incohérences observées) → **vérifier visuellement** chaque sprite, flip manuel (`bake_car.py --flip`) si besoin.

---

## 8. Validation (gate qualité avant installation)

| Test | Critère |
|---|---|
| **Aspect** (bbox recadrée) | **1,8 – 3,0** → vue du dessus OK. **> 3,0** = vue de profil (trop fine) → rejeter. **< 1,8** = tronquée/mal cadrée → rejeter. |
| **Vue du dessus** | capot + toit + coffre visibles, pas de profil |
| **Orientation** | capo à droite (sinon flip) |
| **Fidélité** | silhouette + détails distinctifs + couleur du modèle réel |

> Référence : Mazda recadrée **200×93** (aspect 2,15 ✓) ; un Countach mal généré était **200×49** (aspect 4,08 ✗ = vue de profil).

---

## 9. Sortie & accès

- **Chemin de sortie (VM)** : **`/home/tof/ComfyUI-Shared/output/`** — **toutes les productions y sont** (nommage `car_<id>_<seed>_.png`).
- **Accès** : SSH `tof@192.168.0.90` (mdp `220180`) ; le batch télécharge les PNG depuis `http://192.168.0.90:8189/view?...`.
- **Installation jeu** : `assets/car_<id>.png` (256×128, carrosserie seule). Le jeu charge via le **loader sprite** avec **fallback peintre procédural** si l'image est absente.

---

## 10. Pipeline batch — `tools/batch.mjs`

Chaîne complète (soumission → polling → download → bake → install) :

```
catalog.json (267) → pour chaque voiture :
  1. buildPrompt(id)   : recette §4 (photo-réaliste, top-down, sans roues, fond vert)
  2. submit(id)        : POST /prompt (API H3) → queue
  3. poll(id)          : GET /history → statut → filename
  4. download(id)      : GET /view → PNG brut (1024×512)
  5. nose_dir.py       : détection orientation
  6. bake_car.py       : chroma-key + crop + flip + normalize (256×128)
  7. aspect check      : rejeter si hors 1,8–3,0
  8. install           : assets/car_<id>.png
```

- `pickIds` (ids séparés par virgules) pour cibler un sous-ensemble (ex. les voitures sans sprite, ou un lot de test).
- **File séquentielle** sur le 3060 Ti seul (~5-6 min/image H3). La P100 ne peut pas héberger une 2ᵉ instance (vérifié impossible) — compter ~24 h pour les 267 véhicules.
- `status` : état en temps réel.

---

## 11. Pièges connus (à retenir)

| Piège | Cause | Correction |
|---|---|---|
| Vue de profil au lieu du dessus | « top-down » non respecté | répéter « top-down / from directly above / looking straight down » + aspect check |
| Rendu 8-bit / plat, pas réaliste | négatif interdisait `3d render/shading/reflection` | viser `photorealistic, glossy, reflections` ; **ne pas** bannir le 3D |
| Orientation inversée (capo à gauche) | le modèle flip aléatoirement | `nose_dir.py` + flip manuel si besoin |
| Fond vert dégradé (non keyable) | « green background » seul | « solid **uniform** green **screen** background » |
| Pneus visibles dans la sprite | non demandé explicitement | « NO wheels, NO tires, NO rims » pos **et** négatif |
| Sprite avec roues (à ne pas intégrer) | générée trop tôt | carrosserie **seule** ; les roues sont procedurales dans le jeu |

---

## 12. État actuel

- ✅ **267/267 voitures** — générées (sorties VM ComfyUI), bakées et installées dans `assets/car_<id>.png` ✓
- ✅ **Pipeline** : loader sprite + fallback peintre · bake (`tools/bake_car.py`) · batch (`tools/batch.mjs`) · détecteur d'orientation → intégration (`tools/install_existing.mjs`)
- ✅ **`tools/install_existing.mjs`** : télécharge et bake les sorties VM existantes (sans régénération) ; gate aspect 1.8–3.0 ; les assets déjà installés ne sont jamais écrasés ; préférence `mazda-rx7-fd` → `_00002_.png`
- ⚠️ **Countach** — sprite préexistant (8-bit, ancienne recette) → laissé tel quel pour la revue visuelle
- ⚠️ **Revue visuelle** des 267 sprites : à réaliser (détecteur d'orientation ≈ 90-95 % — cf. ⚠️ ligne 176)
