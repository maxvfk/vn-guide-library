"""Regenerate the Service Worker precache manifest after changing shell assets."""
import argparse
import base64
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
START = '// BEGIN GENERATED SHELL\n'
END = '// END GENERATED SHELL'
SHELL_FILES = (
    'index.html', 'styles.css', 'manifest.webmanifest',
    'app.js', 'backup.js', 'catalog.js', 'data-controls.js', 'dom.js',
    'guide-provider.js', 'guide-search.js', 'guide-targets.js', 'guide.js', 'json-file.js',
    'legacy-progress.js', 'library-store.js', 'pwa.js', 'reading-position.js', 'renderer.js',
    'schema.js', 'viewer.js',
    'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png',
)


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
    return {path: (root / path).read_bytes() for path in SHELL_FILES}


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
