import assert from 'node:assert/strict';
import {channel} from 'node:diagnostics_channel';
import {existsSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import test from 'node:test';
import {createHost} from '../src-tauri/codex-host.mjs';

test('exited Core releases both output streams even when a helper inherited them', {timeout:15000}, async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'geod-core-stdio-'));
  // Our fixture acts as app-server. Its helper deliberately holds both writers
  // until after the assertions. A safety timer also bounds a failed test.
  writeFileSync(join(workspace, 'app-server'), `
    const {spawn} = require('node:child_process');
    const fs = require('node:fs');
    process.stdin.once('data', () => {
      const helper = spawn(process.execPath, ['-e',
        "const f=require('node:fs');f.writeFileSync('helper-ready','ok');setInterval(()=>{if(f.existsSync('release'))process.exit(0)},50);setTimeout(()=>process.exit(1),10000)"
      ], {windowsHide:true, detached:true, stdio:['ignore','inherit','inherit']});
      helper.once('spawn', () => {
        helper.unref();
        setInterval(()=>{if(fs.existsSync('helper-ready')){
          fs.writeFileSync('inherited', 'yes');
          process.exit(17);
        }},30);
        setTimeout(()=>process.exit(19),5000);
      });
    });
  `);
  const events = channel('child_process');
  const children = [];
  const observe = ({process: child}) => children.push(child);
  const host = await createHost({
    codex:process.execPath, home:workspace, toolsFile:resolve('src-tauri/codex-tools.json'),
    emit:()=>{}, receive:()=>()=>{},
  });
  events.subscribe(observe);
  try {
    await assert.rejects(host.turn({workspace, conversationId:'stdio', input:'fixture', history:[]}), /Codex process exited \(17\)/);
    await host.close();
    assert.ok(existsSync(join(workspace, 'inherited')));
    const core = children.find(child => child.pid === host.processId);
    assert.equal(core?.exitCode, 17);
    assert.ok(core.stdout.destroyed, 'Core stdout remains active after exit');
    assert.ok(core.stderr.destroyed, 'Core stderr remains active after exit');
  } finally {
    events.unsubscribe(observe);
    writeFileSync(join(workspace, 'release'), '');
    await host.close();
  }
});
