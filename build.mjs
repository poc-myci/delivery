import { build } from 'esbuild';

await Promise.all(
  ['plan', 'authorship', 'handoff', 'record', 'outcome', 'restore', 'rollback', 'hold', 'infra'].map((name) =>
    build({
      entryPoints: [`src/${name}-action.ts`],
      outfile: `actions/${name}/dist/index.mjs`,
      bundle: true,
      platform: 'node',
      target: 'node24',
      format: 'esm',
      // Packages in CommonJS expect require(), which ES modules do not have.
      banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
      logLevel: 'warning',
    }),
  ),
);
