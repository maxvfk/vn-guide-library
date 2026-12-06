"""Regenerate the Service Worker precache manifest after changing shell assets."""
import argparse
import base64
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
START = '// BEGIN GENERATED SHELL\n'
END = '// END GENERATED SHELL'


def worker_source(worker, assets):
    before, _, suffix = worker.partition(START)
    _, marker, after = suffix.partition(END)
    if not marker:
        raise ValueError('Missing generated shell markers')
    entries = {
        path: 'sha256-' + base64.b64encode(hashlib.sha256(data).digest()).decode('ascii')
        for path, data in sorted(assets.items())
    }
    manifest = 'const ASSETS = ' + json.dumps(entries, indent=2) + ';\n'
    version = hashlib.sha256((before + manifest + after).encode()).hexdigest()[:20]
    return before + START + f"const VERSION = '{version}';\n" + manifest + END + after


def shell_assets(root):
    paths = [root / name for name in ('index.html', 'styles.css', 'manifest.webmanifest')]
    paths += [path for path in root.glob('*.js') if path.name != 'sw.js']
    paths += list((root / 'icons').glob('*.png'))
    return {path.relative_to(root).as_posix(): path.read_bytes() for path in paths}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    file = ROOT / 'sw.js'
    original = file.read_text()
    generated = worker_source(original, shell_assets(ROOT))
    if args.check:
        if original != generated:
            parser.exit(1, 'Run python scripts/update_shell.py to update the app-shell manifest.\n')
    else:
        file.write_text(generated)
