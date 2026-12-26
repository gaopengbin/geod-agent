// Ship the same authenticated loopback transport used by the desktop tests.
// The installed Core runs from its own home without the build's node_modules.
import { rolldown } from 'rolldown';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const bundle = await rolldown({
  input: fileURLToPath(new URL('../src-tauri/codex-socket.mjs', import.meta.url)),
  platform: 'node',
  // Use only the JS implementation and Node's own UTF-8 validation.
  transform: { define: {
    'process.env.WS_NO_BUFFER_UTIL': '"1"',
    'process.env.WS_NO_UTF_8_VALIDATE': '"1"',
  } },
});
try {
  const {output} = await bundle.write({file:resolve(process.argv[2]), format:'esm'});
  if (output.length !== 1 || output[0].type !== 'chunk' || output[0].imports.some(m => !m.startsWith('node:'))) {
    throw new Error('Expected a self-contained Core transport with Node builtins only');
  }
} finally {
  await bundle.close();
}
