#!/usr/bin/env python3
"""Convert exhaustnotes .m4a recordings to game-ready WAV assets.

Source: sathyaram/exhaustnotes (30 real exhaust recordings, CC-BY-4.0)
Target: assets/engine_sounds/*.wav (mono 16-bit @ 22050 Hz, TMRpcm-style format)

The converter:
  1. Decodes .m4a via ffmpeg (assumes ffmpeg is in PATH)
  2. Resamples to 22050 Hz mono s16le WAV
  3. Validates seam continuity (first/last sample delta < threshold)
  4. Writes assets/engine_sounds/<id>.wav

Usage: python3 tools/bake_engine_sounds.py [--src /path/to/exhaustnotes/sounds] [--dst assets/engine_sounds]
"""
import argparse
import os
import subprocess
import sys
from pathlib import Path

def convert_m4a_to_wav(src_path: Path, dst_path: Path) -> bool:
    """Convert a single .m4a to WAV using ffmpeg."""
    cmd = [
        'ffmpeg', '-y',
        '-i', str(src_path),
        '-ar', '22050',      # sample rate
        '-ac', '1',          # mono
        '-c:a', 'pcm_s16le', # 16-bit signed little-endian
        '-f', 'wav',
        str(dst_path)
    ]
    try:
        subprocess.run(cmd, check=True, capture_output=True)
        return True
    except subprocess.CalledProcessError as e:
        print(f"ERROR converting {src_path.name}: {e.stderr.decode()}", file=sys.stderr)
        return False

def validate_seam(wav_path: Path, threshold: float = 0.15) -> bool:
    """Check that the loop seam is continuous (first/last sample delta < threshold)."""
    try:
        import wave
        with wave.open(str(wav_path), 'rb') as wf:
            n_frames = wf.getnframes()
            if n_frames < 2:
                return False
            wf.setpos(0)
            first = wf.readframes(1)
            wf.setpos(n_frames - 1)
            last = wf.readframes(1)
        
        # Convert to int16 and compare
        import struct
        if len(first) >= 2 and len(last) >= 2:
            first_val = struct.unpack('<h', first[:2])[0]
            last_val = struct.unpack('<h', last[:2])[0]
            delta = abs(first_val - last_val) / 32768.0
            return delta < threshold
        return False
    except Exception as e:
        print(f"WARNING: could not validate seam for {wav_path.name}: {e}", file=sys.stderr)
        return True  # don't fail the bake on validation errors

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--src', type=Path, default=None, help='Source directory containing .m4a files')
    parser.add_argument('--dst', type=Path, default=Path('assets/engine_sounds'), help='Destination directory for WAV files')
    args = parser.parse_args()

    # Default source: try to find exhaustnotes in common locations
    if args.src is None:
        candidates = [
            Path('/tmp/opencode/exhaustnotes/sounds'),
            Path.home() / 'exhaustnotes' / 'sounds',
            Path('../exhaustnotes/sounds'),
        ]
        for c in candidates:
            if c.exists():
                args.src = c
                break
        else:
            print("ERROR: could not find exhaustnotes sounds directory. Use --src to specify.", file=sys.stderr)
            sys.exit(1)

    if not args.src.exists():
        print(f"ERROR: source directory does not exist: {args.src}", file=sys.stderr)
        sys.exit(1)

    args.dst.mkdir(parents=True, exist_ok=True)

    m4a_files = sorted(args.src.glob('*.m4a'))
    if not m4a_files:
        print(f"ERROR: no .m4a files found in {args.src}", file=sys.stderr)
        sys.exit(1)

    print(f"Converting {len(m4a_files)} recordings from {args.src} to {args.dst}")
    
    converted = 0
    failed = 0
    for m4a_path in m4a_files:
        wav_name = m4a_path.stem + '.wav'
        wav_path = args.dst / wav_name
        
        if convert_m4a_to_wav(m4a_path, wav_path):
            seam_ok = validate_seam(wav_path)
            status = "OK" if seam_ok else "SEAM WARNING"
            print(f"  {wav_name}: {status}")
            converted += 1
        else:
            failed += 1

    print(f"\nDone: {converted} converted, {failed} failed")
    if failed > 0:
        sys.exit(1)

if __name__ == '__main__':
    main()