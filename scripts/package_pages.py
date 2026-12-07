"""Build the allowlisted static GitHub Pages artifact in a new directory."""
import argparse
from pathlib import Path

from update_shell import ROOT, shell_assets, worker_source


def package(destination):
    assets = shell_assets(ROOT)
    worker = (ROOT / 'sw.js').read_bytes()
    if worker_source(worker.decode('utf-8'), assets).encode('utf-8') != worker:
        raise ValueError('Run python scripts/update_shell.py before packaging')
    destination.mkdir(parents=True)
    for name, data in {**assets, 'sw.js': worker, '.nojekyll': b''}.items():
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path)
    package(parser.parse_args().destination)
