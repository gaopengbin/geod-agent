"""Local-only checks for publication cost routing and its evidence inputs."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import release_pipeline as pipeline
from release_flow import save, sha
from release_prepare import delivery_cost, prepare, prior_catalog


class UpdateCostTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.prior = self.root / 'artifacts/release-old'
        self.latest = self.prior / 'latest.json'
        self.index = self.prior / 'cos-1.0.0/component-update.json'
        save(self.index, {'schema': 1, 'version': '1.0.0', 'platform': 'windows-x86_64',
                          'runtimes': [{'id': 'a', 'manifestSha256': 'a' * 64}]})
        self.pointer = {'bytes': self.index.stat().st_size, 'sha256': sha(self.index)}
        save(self.latest, {'version': '1.0.0', 'componentUpdate': self.pointer})
        self.spec = {'previousCdnIndexSha256': sha(self.latest)}
        self.new = {'version': '1.0.1', 'componentUpdate': {'bytes': 3, 'signature': 'keep'},
                    'platforms': {'windows-x86_64': {'url': 'setup', 'signature': 'unaltered'}}}
        self.catalog = {'application': {'bytes': 10}, 'runtimes': [
            {'id': 'a', 'manifestSha256': 'a' * 64, 'artifact': {'bytes': 12}},
            {'id': 'b', 'manifestSha256': 'b' * 64, 'artifact': {'bytes': 20}}]}

    def previous(self):
        return prior_catalog(self.latest, self.index, self.spec['previousCdnIndexSha256'])

    def test_only_changed_pins_count_and_tie_goes_to_full(self):
        pointer = self.new['componentUpdate']
        result = delivery_cost(self.new, self.catalog, 33, self.previous())
        self.assertEqual(result['changedRuntimes'], ['b'])
        self.assertEqual(result['componentsBytes'], 33)
        self.assertEqual(result['legacyRoute'], 'full')
        self.assertIs(self.new['componentUpdateBySize'], pointer)
        self.assertNotIn('componentUpdate', self.new)
        self.assertEqual(self.new['platforms']['windows-x86_64'],
                         {'url': 'setup', 'signature': 'unaltered', 'bytes': 33})

    def test_previous_cost_routing_is_readable_next_time(self):
        save(self.latest, {'version': '1.0.0', 'componentUpdateBySize': self.pointer})
        self.spec['previousCdnIndexSha256'] = sha(self.latest)
        result = delivery_cost(self.new, self.catalog, 34, self.previous())
        self.assertEqual(result['legacyRoute'], 'components')
        self.assertIn('componentUpdate', self.new)
        self.assertNotIn('componentUpdateBySize', self.new)

    def test_unavailable_baseline_stays_unknown(self):
        with patch.object(pipeline, 'ROOT', self.root):
            self.assertEqual(pipeline.previous_inputs({'previousCdnIndexSha256': '0' * 64}), [])
        result = delivery_cost(self.new, self.catalog, 512)
        self.assertIsNone(result['componentsBytes'])
        self.assertIsNone(result['changedRuntimes'])
        self.assertIn('componentUpdate', self.new)

    def test_bad_sizes_and_untrusted_baseline_are_rejected(self):
        for bad in [0, None, False, -1, '10', 0.5]:
            with self.assertRaises(ValueError):
                delivery_cost(self.new, self.catalog, bad)
        with self.assertRaises(ValueError):
            pipeline.previous_inputs({**self.spec, 'previousRelease': self.prior,
                                      'previousCdnIndexSha256': '0' * 64})
        self.index.write_bytes(self.index.read_bytes() + b' ')
        with self.assertRaises(ValueError):
            self.previous()
        save(self.latest, {'version': '1.0.0', 'componentUpdate': self.pointer,
                           'componentUpdateBySize': self.pointer})
        with self.assertRaises(ValueError):
            prior_catalog(self.latest, self.index, sha(self.latest))

    def test_release_worktree_and_resume_hashes(self):
        checkout = self.root / 'agent-1.0.0'
        checkout.mkdir()
        (checkout / '.git').touch()
        source = self.root / 'next'
        source.mkdir()
        (source / '.git').touch()
        staged = checkout / 'artifacts/release-old'
        staged.parent.mkdir()
        self.prior.rename(staged)
        candidate = source / 'artifacts/candidate'
        save(candidate / 'candidate.json', {'version': '1.0.1'})
        spec = dict(self.spec, candidate=str(candidate), output=str(source / 'artifacts/result'),
                    validationReceipts=[source / 'checks.json'], publicConfig=source / 'public.json',
                    notes=source / 'notes.md', target='a' * 40, websiteBuild=str(source / 'site'),
                    releaseId='offline-fixture')
        with patch.object(pipeline, 'ROOT', source), patch.object(pipeline.subprocess, 'run') as git:
            git.return_value.stdout = f'worktree {checkout}\0HEAD {"a" * 40}\0\0'.encode()
            recipe = pipeline.recipe(spec)
        step = next(s for s in recipe['steps'] if s['id'] == 'public-files')
        self.assertEqual(step['externalInputs'], [
            str((staged / 'latest.json').resolve()),
            str((staged / 'cos-1.0.0/component-update.json').resolve())])
        self.assertIn(self.spec['previousCdnIndexSha256'], step['command'])
        self.assertIn('artifacts/result/update-cost.json', step['outputs'])

    def test_preparation_does_not_rewrite_signed_payloads_or_publish_cost_receipt(self):
        folder, out = self.root / 'candidate', self.root / 'staged'
        folder.mkdir()
        checks = []
        def artifact(name, payload):
            f = folder / name
            f.write_bytes(payload)
            (folder / (name + '.sig')).write_text('detached', encoding='utf-8')
            checks.append({'name': name, 'bytes': len(payload), 'sha256': sha(f)})
            return dict(url='https://download.laogao.xyz/agent-updates/windows-x86_64/1.0.1/' + name,
                        signature='detached', bytes=len(payload), sha256=sha(f))

        setup = artifact('GeoD Agent_1.0.1_x64-setup.exe', b'setup' * 40)
        setup.pop('bytes')
        setup.pop('sha256')
        signed = dict(version='1.0.1', schema=1, platform='windows-x86_64',
                      application=artifact('app.exe', b'app'), runtimes=[
                          dict(id='a', manifestSha256='b' * 64, artifact=artifact('a.tar.gz', bytes(210)))])
        index = json.dumps(signed).encode()
        pointer = artifact('component-update.json', index)
        save(folder / 'latest.json', {'version': '1.0.1', 'platforms': {'windows-x86_64': setup},
                                      'componentUpdate': pointer})
        portable = folder / 'GeoD-Agent-1.0.1-windows-x64.zip'
        portable.write_bytes(b'fixture')
        save(folder / 'candidate.json', {'version': '1.0.1', 'artifacts': {portable.name: {'sha256': sha(portable)}}})
        signatures = self.root / 'signatures.json'
        notes = self.root / 'notes.md'
        notes.write_text('local', encoding='utf-8')
        def stage():
            save(signatures, {'passed': True, 'version': '1.0.1', 'checks': checks})
            return prepare(folder, out, signatures, notes, previous_latest=self.latest,
                           previous_index=self.index, previous_sha=sha(self.latest))
        self.assertTrue(stage()['passed'])
        self.assertTrue((out / 'update-cost.json').is_file())
        for distribution in ('cos-1.0.1', 'github-1.0.1'):
            public = out / distribution
            self.assertEqual((public / 'component-update.json').read_bytes(), index)
            self.assertFalse((public / 'update-cost.json').exists())
            manifest = json.loads((public / 'latest.json').read_text(encoding='utf-8'))
            self.assertEqual(manifest['componentUpdateBySize'], pointer)
            self.assertEqual(manifest['platforms']['windows-x86_64']['bytes'], 200)
        checks[0]['bytes'] += 1
        with self.assertRaises(ValueError):
            stage()


if __name__ == '__main__':
    unittest.main()
