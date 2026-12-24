"""Build the personal overlay outside the repository; does not deploy anything."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import tarfile

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    output = args.output.resolve()
    if output.is_relative_to(ROOT):
        parser.error('Build output must be outside the repository')
    version = json.loads((ROOT/'personal/version.json').read_text(encoding='utf-8'))
    inventory = json.loads((ROOT/'personal/upstream-baseline.json').read_text(encoding='utf-8'))
    payload = {}
    for relative, name in version['gateway_overlay'].items():
        data = (ROOT/relative).read_bytes()
        if name.endswith('.py'):compile(data, relative, 'exec')
        payload[name] = data
    manifest = {
        'version': version['version'],
        'upstream_commit': version['upstream_commit'],
        'sha256': {name: hashlib.sha256(data).hexdigest() for name, data in payload.items()},
        'baseline_sha256': {name:value for name,value in inventory['sha256'].items() if name not in payload},
    }
    payload['manifest.json'] = json.dumps(manifest, indent=2).encode()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tarfile.open(output, 'w:gz') as archive:
        for name, data in payload.items():
            info = tarfile.TarInfo(name)
            info.size, info.mode = len(data), 0o644
            archive.addfile(info, io.BytesIO(data))
    print(f'{output}\nSHA256 {hashlib.sha256(output.read_bytes()).hexdigest()}')


if __name__ == '__main__':
    main()
