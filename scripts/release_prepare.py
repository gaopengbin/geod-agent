"""Prepare an explicit public allowlist from locally verified signed descriptors."""
import argparse
import json
from pathlib import Path
import shutil
from urllib.parse import unquote, urlsplit
from release_flow import save, sha


def prior_catalog(latest_file, index_file, expected_sha):
    """Only compare against the exact previous public release, never an arbitrary candidate."""
    latest_file, index_file = Path(latest_file), Path(index_file)
    if latest_file.stat().st_size > 1_000_000 or index_file.stat().st_size > 1_000_000:
        raise ValueError('Previous release metadata is too large')
    if not expected_sha or sha(latest_file) != expected_sha:
        raise ValueError('Previous update manifest does not match the pinned CDN index')
    previous = json.loads(latest_file.read_text(encoding='utf-8'))
    pointers = [previous[k] for k in ('componentUpdate', 'componentUpdateBySize') if k in previous]
    if len(pointers) != 1 or pointers[0]['sha256'] != sha(index_file) or pointers[0]['bytes'] != index_file.stat().st_size:
        raise ValueError('Previous runtime catalog differs from the pinned manifest')
    catalog = json.loads(index_file.read_text(encoding='utf-8'))
    if catalog['version'] != previous['version'] or catalog['schema'] != 1 or catalog['platform'] != 'windows-x86_64':
        raise ValueError('Incompatible previous runtime catalog')
    pins = {item['id']: item['manifestSha256'] for item in catalog['runtimes']}
    if len(pins) != len(catalog['runtimes']) or not pins:
        raise ValueError('Invalid previous runtime list')
    return previous['version'], pins


def delivery_cost(latest, index, installer_bytes, previous=None):
    """Add a non-authoritative size hint. Do not edit signed files or their URLs."""
    if type(installer_bytes) is not int or installer_bytes <= 0:
        raise ValueError('Missing verified installer size')
    if 'componentUpdateBySize' in latest:
        raise ValueError('Use the unmodified signed candidate')
    full = latest['platforms']['windows-x86_64']
    full['bytes'] = installer_bytes
    summary = {'version': latest['version'], 'fullBytes': installer_bytes,
               'priorVersion': None, 'changedRuntimes': None, 'componentsBytes': None,
               'legacyRoute': 'components', 'currentRoute': 'compare-local'}
    if previous is None:
        return summary
    prior_version, pins = previous
    changed = [p for p in index['runtimes'] if pins.get(p['id']) != p['manifestSha256']]
    # Old clients download the signed index only on the component path.
    cost = (latest['componentUpdate']['bytes'] + index['application']['bytes']
            + sum(p['artifact']['bytes'] for p in changed))
    summary.update(priorVersion=prior_version, changedRuntimes=[p['id'] for p in changed],
                   componentsBytes=cost)
    if cost >= installer_bytes:
        # Legacy clients see a normal full-only update. New clients can still
        # choose a cheaper signed component set if their local cache differs.
        latest['componentUpdateBySize'] = latest.pop('componentUpdate')
        summary['legacyRoute'] = 'full'
    return summary


def prepare(candidate, output, signatures, notes, *, previous_latest=None, previous_index=None, previous_sha=None):
    candidate, output = Path(candidate).resolve(), Path(output).resolve()
    latest = json.loads((candidate / 'latest.json').read_text(encoding='utf-8'))
    version = latest['version']
    index = json.loads((candidate / 'component-update.json').read_text(encoding='utf-8'))
    verified = json.loads(Path(signatures).read_text(encoding='utf-8'))
    if verified.get('passed') is not True or verified['version'] != version or index['version'] != version:
        raise ValueError('Local signed artifact verification is required')
    descriptors = [latest['platforms']['windows-x86_64'], latest['componentUpdate'], index['application']]
    descriptors.extend(item['artifact'] for item in index['runtimes'])
    checks = {item['name']: item for item in verified['checks']}
    if len(checks) != len(descriptors) or len(checks) != len(verified['checks']):
        raise ValueError('Signature inventory does not match the public descriptors')
    names = set()
    for item in descriptors:
        url = urlsplit(item['url'])
        name = unquote(Path(url.path).name)
        if url.scheme != 'https' or url.netloc != 'download.laogao.xyz' or url.query or url.fragment:
            raise ValueError('Use the reviewed CDN base before signing')
        if url.path.rsplit('/', 1)[0] != '/agent-updates/windows-x86_64/' + version:
            raise ValueError('Descriptor version path differs')
        file = candidate / name
        if '/' in name or '\\' in name or '..' in name or name not in checks or sha(file) != checks[name]['sha256']:
            raise ValueError('Signature receipt is stale or contains unsafe names')
        if (candidate / (name + '.sig')).read_text(encoding='utf-8').strip() != item['signature']:
            raise ValueError('Detached signature differs from the signed descriptor')
        if type(checks[name]['bytes']) is not int or file.stat().st_size != checks[name]['bytes'] or checks[name]['bytes'] <= 0:
            raise ValueError('Signature receipt size differs')
        if item is not descriptors[0] and (type(item.get('bytes')) is not int or item['bytes'] != checks[name]['bytes'] or item.get('sha256') != checks[name]['sha256']):
            raise ValueError('Component descriptor differs from verified bytes')
        if name in names:
            raise ValueError('Duplicate update asset')
        names.update([name, name + '.sig'])
    record = json.loads((candidate / 'candidate.json').read_text(encoding='utf-8'))
    portable = f'GeoD-Agent-{version}-windows-x64.zip'
    if record['version'] != version or sha(candidate / portable) != record['artifacts'][portable]['sha256']:
        raise ValueError('Portable package differs from build receipt')
    names.add(portable)
    if bool(previous_latest) != bool(previous_index):
        raise ValueError('Both previous release manifests are required')
    previous = prior_catalog(previous_latest, previous_index, previous_sha) if previous_latest else None
    installer = candidate / f'GeoD Agent_{version}_x64-setup.exe'
    if unquote(Path(urlsplit(descriptors[0]['url']).path).name) != installer.name:
        raise ValueError('The full descriptor must reference the verified setup file')
    pricing = delivery_cost(latest, index, checks[installer.name]['bytes'], previous)
    latest['notes'] = Path(notes).read_text(encoding='utf-8')
    # The signed component index and all its URLs remain byte-for-byte intact.
    output.mkdir(parents=True, exist_ok=True)
    save(output / 'update-cost.json', pricing)
    save(output / 'latest.json', latest)
    cos, github = output / ('cos-' + version), output / ('github-' + version)
    for folder in [cos, github]:
        folder.mkdir(exist_ok=True)
        expected = {name.replace('GeoD Agent_', 'GeoD.Agent_') if folder == github else name for name in names}
        expected.update(['latest.json', 'SHA256SUMS-release.txt'])
        if any(file.name not in expected for file in folder.iterdir()):
            raise ValueError('Public staging folder contains extra files')
        for name in sorted(names):
            target_name = name.replace('GeoD Agent_', 'GeoD.Agent_') if folder == github else name
            target = folder / target_name
            if not target.exists() or sha(target) != sha(candidate / name):
                shutil.copy2(candidate / name, target)
        shutil.copy2(output / 'latest.json', folder / 'latest.json')
        (folder / 'SHA256SUMS-release.txt').write_text(''.join(sha(file) + '  ' + file.name + '\n'
            for file in sorted(folder.iterdir()) if file.name != 'SHA256SUMS-release.txt'), encoding='utf-8')
    objects = [{'name': f.name, 'key': f'agent-updates/windows-x86_64/{version}/{f.name}',
                'bytes': f.stat().st_size, 'sha256': sha(f),
                'cacheControl': 'public, immutable, max-age=31536000'} for f in sorted(cos.iterdir())]
    plan = {'version': version, 'objects': objects, 'cosFiles': [str(cos / i['name']) for i in objects],
            'githubFiles': [str(f) for f in sorted(github.iterdir())], 'mutableLatest': str(output / 'latest.json')}
    save(output / 'public-objects.json', plan)
    return {'passed': True, 'version': version, 'objects': len(objects), 'largeCdnDownloads': 0}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('candidate', 'output', 'signatures', 'notes'):
        parser.add_argument('--' + name, required=True, type=Path)
    parser.add_argument('--previous-latest', type=Path)
    parser.add_argument('--previous-index', type=Path)
    parser.add_argument('--previous-sha')
    args = parser.parse_args()
    print(json.dumps(prepare(**vars(args))))
