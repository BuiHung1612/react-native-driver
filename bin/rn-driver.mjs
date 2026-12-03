#!/usr/bin/env node
// rn-driver <command>             drive the app (default)
// rn-driver map [options]         generate the agent map (see README)
// rn-driver traces <file...>      draft recipes from agent transcripts
const sub = process.argv[2];
if (sub === 'map' || sub === 'traces') {
  process.argv.splice(2, 1);
  await (await import(`../src/${sub}.mjs`)).main();
} else await import('../src/cli.mjs');
