import { build } from 'esbuild'
import { copyFile, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
await build({
  entryPoints: ['src/server/start.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  outfile: 'dist/server.cjs',
  external: ['bufferutil', 'utf-8-validate'],
  legalComments: 'external',
  define: { 'process.env.POKER_VERSION': JSON.stringify(pkg.version) },
})
await copyFile('node_modules/@fontsource-variable/inter/LICENSE', 'dist/Inter-LICENSE.txt')
const guide = readFileSync('README.md', 'utf8').split('## Разработка из исходников')[0].trim()
await writeFile('dist/README.txt', '\uFEFF' + guide.replaceAll(/[*#`]/g, '').replaceAll('\n', '\r\n') + '\r\n')
const notices = []
for (const name of [
  'react',
  'react-dom',
  'scheduler',
  'motion',
  'motion-dom',
  'motion-utils',
  'framer-motion',
  'lucide-react',
  'qrcode',
  'dijkstrajs',
  'tslib',
  'ws',
  'zod',
]) {
  const file =
    name === 'qrcode'
      ? 'license'
      : name === 'tslib'
        ? 'LICENSE.txt'
        : /motion|dijkstra/.test(name)
          ? 'LICENSE.md'
          : 'LICENSE'
  notices.push(name + '\n\n' + readFileSync('node_modules/' + name + '/' + file, 'utf8'))
}
await writeFile('dist/Third-party-notices.txt', notices.join('\n\n------------\n\n'))
await writeFile(
  'dist/Start.cmd',
  [
    '@echo off',
    'cd /d "%~dp0"',
    'node -e "process.exit(Number(process.versions.node.split(\'.\')[0]) >= 24 ? 0 : 1)" 2>nul',
    'if errorlevel 1 (',
    '  echo Poker SS requires Node.js 24 LTS.',
    '  pause',
    '  exit /b 1',
    ')',
    'node server.cjs --open',
    'if errorlevel 1 pause',
    '',
  ].join('\r\n'),
)
