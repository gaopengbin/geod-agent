"""Generate a resumable, reviewed release recipe from an already built candidate.

Build/signing stays in build-signed-update-candidate.py; this command does not
rebuild a package just to publish it. Test/build receipts are required inputs.
"""
import argparse
import json
import re
from pathlib import Path
import subprocess
import sys
from release_flow import save, sha

ROOT = Path(__file__).resolve().parents[1]


def release_folders():
    """Look only in this checkout and named release checkouts of the same repo."""
    yield from sorted((ROOT / 'artifacts').glob('release-*'))
    if not (ROOT / '.git').exists():
        return
    try:
        entries = subprocess.run(
            ['git', 'worktree', 'list', '--porcelain', '-z'], cwd=ROOT, check=True,
            capture_output=True, timeout=5,
        ).stdout.decode('utf-8', errors='replace').split('\0')
    except (OSError, subprocess.SubprocessError):
        return
    for entry in entries:
        if not entry.startswith('worktree '):
            continue
        checkout = Path(entry.removeprefix('worktree '))
        if not re.fullmatch(r'agent-\d+\.\d+\.\d+', checkout.name):
            continue
        if checkout == ROOT or checkout.is_symlink() or not (checkout / '.git').is_file():
            continue
        yield from sorted((checkout / 'artifacts').glob('release-*'))


def previous_inputs(spec):
    """Use small local receipts only. An explicitly supplied release must match."""
    expected = spec['previousCdnIndexSha256']
    explicit = spec.get('previousRelease')
    folders = [Path(explicit).resolve()] if explicit else release_folders()
    for folder in folders:
        if not explicit and (folder.is_symlink() or folder.name.startswith('release-candidate-')):
            continue
        latest = folder/'latest.json'
        if not latest.is_file() or latest.is_symlink() or latest.stat().st_size > 1_000_000 or sha(latest) != expected:
            if explicit:
                raise ValueError('previousRelease does not match previousCdnIndexSha256')
            continue
        manifest = json.loads(latest.read_text(encoding='utf-8'))
        version = manifest['version']
        if not re.fullmatch(r'\d+\.\d+\.\d+', version):
            raise ValueError('Expected formal previous version')
        catalog = folder/('cos-' + version)/'component-update.json'
        if catalog.is_file() and not catalog.is_symlink():
            return [str(latest.resolve()), str(catalog.resolve())]
        if explicit:
            raise ValueError('No previous component index in previousRelease')
    return []


def recipe(spec):
    candidate = Path(spec['candidate']).resolve()
    output = Path(spec['output']).resolve()
    if not candidate.is_relative_to(ROOT / 'artifacts') or not output.is_relative_to(ROOT / 'artifacts'):
        raise ValueError('Candidate and publisher state must stay in repo artifacts')
    if not spec.get('validationReceipts'):
        raise ValueError('Reviewed build and changed-area test receipts are required')
    version = json.loads((candidate/'candidate.json').read_text(encoding='utf-8'))['version']
    def relative(file):
        file = Path(file).resolve()
        if not file.is_relative_to(ROOT):
            raise ValueError('Release input must be inside repo')
        return file.relative_to(ROOT).as_posix()
    c, o = relative(candidate), relative(output)
    notes, config = relative(spec['notes']), relative(spec['publicConfig'])
    validate = [relative(path) for path in spec['validationReceipts']]
    python = sys.executable
    steps = []
    def step(name, command, inputs, outputs, effect='local', reuse=True):
        steps.append({'id': name, 'command': command, 'inputs': inputs, 'outputs': outputs,
                      'effect': effect, 'reuse': reuse})
    step('review', [python, '-X', 'utf8', 'scripts/release_review.py', '--candidate', c,
         '--target', spec['target'], '--receipt', o+'/review.json', *sum([['--validation', p] for p in validate], [])],
         ['scripts/release_review.py', c+'/candidate.json', *validate], [o+'/review.json'], reuse=False)
    step('signatures', ['node', 'scripts/verify-release-signatures.mjs', c, config, o+'/signatures.json'],
         ['scripts/verify-release-signatures.mjs', 'scripts/update-candidate.mjs', config,
          c+'/latest.json', c+'/component-update.json', c+'/*.exe', c+'/*.tar.gz'], [o+'/signatures.json'])
    step('payload', [python, '-X', 'utf8', 'scripts/release_payload.py', c, o+'/payload.json'],
         ['scripts/release_payload.py', 'scripts/extract-release-candidate.py', 'scripts/release_inventory.py', c+'/candidate.json',
          c+'/*.exe', c+f'/GeoD-Agent-{version}-windows-x64/geod-agent-desktop.exe'], [o+'/payload.json', c+'/installer-payload'])
    previous = previous_inputs(spec)
    compare = (['--previous-latest', previous[0], '--previous-index', previous[1],
                '--previous-sha', spec['previousCdnIndexSha256']] if previous else [])
    step('public-files', [python, '-X', 'utf8', 'scripts/release_prepare.py', '--candidate', c,
         '--output', o, '--signatures', o+'/signatures.json', '--notes', notes, *compare],
         ['scripts/release_prepare.py', o+'/review.json', o+'/signatures.json', o+'/payload.json', notes,
          c+'/candidate.json', c+'/latest.json', c+'/component-update.json', c+'/*.exe', c+'/*.sig', c+'/*.zip', c+'/*.tar.gz'],
         [o+'/public-objects.json', o+'/latest.json', o+'/update-cost.json', o+'/cos-'+version, o+'/github-'+version])
    if previous:
        steps[-1]['externalInputs'] = previous
    plan = o+'/public-objects.json'
    publisher_python = spec.get('publisherPython') or next((str(path) for path in [
        ROOT/'artifacts/release-tools/Scripts/python.exe',
        ROOT/'artifacts/release-flow-tools/venv/Scripts/python.exe'] if path.is_file()), python)
    step('cos-assets', [publisher_python, '-X', 'utf8', 'scripts/release_cos.py', 'assets', '--plan', plan,
         '--receipt', o+'/cos-assets.json'], ['scripts/release_cos.py', plan, o+'/cos-'+version],
         [o+'/cos-assets.json'], 'cloud', False)
    common = ['--plan', plan, '--target', spec['target'], '--notes', notes]
    step('github-draft', [python, '-X', 'utf8', 'scripts/release_github.py', 'stage', *common,
         '--receipt', o+'/github-draft.json'], ['scripts/release_github.py', plan, notes, o+'/github-'+version],
         [o+'/github-draft.json'], 'cloud', False)
    # Website content and its preview remain authored/reviewed before publishing.
    # Build is local; publisher packages only Agent pages + hashed shared assets.
    for item in spec.get('websiteSteps', []):
        steps.append(item)
    site = spec['websiteBuild']
    release_id = spec['releaseId']
    step('origin-prepare', [python, '-X', 'utf8', 'scripts/release_origin.py', 'prepare', '--site', site,
         '--latest', o+'/latest.json', '--output', o, '--release-id', release_id],
         ['scripts/release_origin.py', o+'/latest.json', plan],
         [o+'/website-deploy-plan.json', o+'/website-agent.tar.gz'], 'server-read')
    steps[-1]['externalInputs'] = [str(Path(site)/name) for name in ['agent.html','agent.txt','en/agent.html','en/agent.txt','_next/static']]
    step('github-publish', [python, '-X', 'utf8', 'scripts/release_github.py', 'publish', *common,
         '--receipt', o+'/github-published.json'], ['scripts/release_github.py', plan, notes,
         o+'/cos-assets.json', o+'/github-draft.json', o+'/github-'+version], [o+'/github-published.json'], 'cloud', False)
    step('origin-activate', [python, '-X', 'utf8', 'scripts/release_origin.py', 'activate', '--output', o,
         '--latest', o+'/latest.json'], ['scripts/release_origin.py', 'scripts/release_activate.py',
         o+'/website-deploy-plan.json', o+'/website-agent.tar.gz', o+'/latest.json', o+'/github-published.json'],
         [o+'/origin-activation.json'], 'server', False)
    step('cos-index', [publisher_python, '-X', 'utf8', 'scripts/release_cos.py', 'index', '--plan', plan,
         '--receipt', o+'/cos-assets.json', '--previous-sha256', spec['previousCdnIndexSha256'],
         '--backup', o+'/cdn-latest-before.json'], ['scripts/release_cos.py', plan, o+'/cos-assets.json',
         o+'/origin-activation.json'], [o+'/cos-index-receipt.json'], 'cloud', False)
    step('public-verify', [python, '-X', 'utf8', 'scripts/release_verify.py', '--output', o],
         ['scripts/release_verify.py', o+'/public-objects.json', o+'/website-deploy-plan.json',
          o+'/latest.json', o+'/cos-index-receipt.json'], [o+'/public-verification.json'], 'read', False)
    return {'root': str(ROOT), 'state': o+'/flow', 'version': version, 'steps': steps}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('spec', type=Path)
    parser.add_argument('--recipe', required=True, type=Path)
    args = parser.parse_args()
    result = recipe(json.loads(args.spec.read_text(encoding='utf-8')))
    save(args.recipe, result)
    print(json.dumps({'prepared': True, 'version': result['version'], 'steps': len(result['steps']),
                      'recipe': str(args.recipe), 'published': False}))
