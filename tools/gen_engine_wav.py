#!/usr/bin/env python3
"""Génère assets/engine_loop.wav — l'échantillon moteur bouclable du jeu.

Inspiré de TMRpcm (TMRh20) : une bibliothèque Arduino qui lit des WAV mono
8-32 kHz depuis une carte SD et varie la vitesse de lecture avec un timer.
Ici le même principe, côté navigateur : on embarque UN sample moteur calé sur
ENGINE_BASE_RPM tours/min (exporté par src/engineaudio.js), et Web Audio le
joue en boucle avec playbackRate = rpm / ENGINE_BASE_RPM — pitch ET tempo
montent donc ensemble avec le compte-tours, comme un vrai sample d'engine.

Contenu de l'échantillon (numpy pur, zéro dépendance runtime) :
  - un noyau harmonique sin(k·phase)/k^1.3 (le tonal du moteur, k=1..6) ;
  - une rafale de bruit de combustion par cycle (attaque vive, decay exponentiel) ;
  - une AM lente périodique sur la boucle entière (respirations, seamless).
Le nombre de cycles est entier → la boucle se rejoue sans click.

Usage : python3 tools/gen_engine_wav.py [--rpm 2000] [--cycles 24] [--out assets/engine_loop.wav]
"""
import argparse
import math
import wave

import numpy as np

SR = 22050  # Hz — dans la plage 8-32 kHz de TMRpcm, largement assez pour un moteur


def render_engine(base_rpm: float, cycles: int) -> np.ndarray:
    """Un nombre entier de cycles de combustion → boucle seamless."""
    f0 = base_rpm / 30.0  # fréquence de allumage : rpm/60 × cylinders/2 (4 cyl)
    n = int(round(SR * cycles / f0))          # durée exacte de la boucle
    t = np.arange(n) / SR
    phase = 2.0 * math.pi * f0 * t

    # Noyau tonal : harmoniques du régime, amplitude ~1/k^1.3 (bruit rose-ish).
    core = np.zeros(n)
    for k in range(1, 7):
        core += np.sin(k * phase) / (k ** 1.3)

    # Rafale de combustion par cycle : position dans le cycle ∈ [0,1),
    # enveloppe exponentielle (tau ≈ 0.25 cycle ≈ 4 ms à 2000 tr/min).
    cyc_pos = (t * f0) % 1.0
    env = np.exp(-cyc_pos / 0.25)
    rng = np.random.default_rng(42)  # reproductible : même WAV à chaque génération
    crackle = rng.standard_normal(n) * env ** 2

    mix = core * 0.55 + crackle * 0.45

    # AM lente, périodique sur la boucle entière → seamless par construction.
    mix *= 1.0 + 0.12 * np.sin(2.0 * math.pi * t / (n / SR))

    # Normalise à -6 dBFS puis arrondit en PCM 16 bits.
    peak = float(np.max(np.abs(mix))) or 1.0
    return np.int16(np.clip(mix / peak * 0.5 * 32767, -32768, 32767))


def write_wav(path: str, samples: np.ndarray) -> None:
    with wave.open(path, "wb") as w:
        w.setnchannels(1)          # mono — comme TMRpcm
        w.setsampwidth(2)          # PCM 16 bits
        w.setframerate(SR)
        w.writeframes(samples.tobytes())


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--rpm", type=float, default=2000.0,
                    help="régime de référence de l'échantillon (défaut 2000 — doit matcher ENGINE_BASE_RPM dans src/engineaudio.js)")
    ap.add_argument("--cycles", type=int, default=24, help="nombre de cycles de combustion dans la boucle")
    ap.add_argument("--out", default="assets/engine_loop.wav")
    args = ap.parse_args()

    samples = render_engine(args.rpm, args.cycles)
    write_wav(args.out, samples)
    dur = len(samples) / SR
    print(f"{args.out} : {len(samples)} échantillons mono 16 bits @ {SR} Hz "
          f"= {dur:.3f}s, {args.cycles} cycles @ {args.rpm:.0f} tr/min "
          f"(f0 = {args.rpm / 30.0:.1f} Hz)")


if __name__ == "__main__":
    main()
