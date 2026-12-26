/**
 * Build the DLSS helper (Windows with Visual Studio's C++ tools; nothing to build elsewhere):
 *   node native/dlss/build.mjs <output folder>
 * Without the tools it says so and the app is built without DLSS (its controls stay hidden).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function buildDlss(outDir) {
  if (process.platform !== 'win32') return false;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const vswhere = path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  const vs = fs.existsSync(vswhere)
    ? spawnSync(vswhere, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath'], { encoding: 'utf8' }).stdout.trim()
    : '';
  if (!vs) {
    console.warn('No Visual Studio C++ tools: built without the DLSS helper.');
    return false;
  }
  fs.mkdirSync(outDir, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'profeye-dlss-'));
  // A batch file: cmd's own quoting rules make a one-line `call vcvars && cl` with spaces in both paths unreliable.
  const bat = path.join(work, 'build.bat');
  fs.writeFileSync(bat, [
    '@echo off', 'chcp 65001 >nul',
    `call "${path.join(vs, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')}" >nul || exit /b 1`,
    `cl /nologo /std:c++17 /EHsc /O2 /MT /W3 /utf-8 "${path.join(here, 'main.cpp')}" /Fo"${work}\\\\" /Fe"${path.join(outDir, 'profeye-dlss.exe')}" ` +
      '/link d3d12.lib dxgi.lib d3dcompiler.lib dxguid.lib wintrust.lib crypt32.lib advapi32.lib ws2_32.lib shell32.lib user32.lib',
  ].join('\r\n'));
  const r = spawnSync('cmd.exe', ['/d', '/c', bat], { stdio: 'inherit' });
  fs.rmSync(work, { recursive: true, force: true });
  if (r.status !== 0) console.warn('The DLSS helper did not build: the app is built without it.');
  return r.status === 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(buildDlss(path.resolve(process.argv[2] ?? '.')) ? 0 : 1);
