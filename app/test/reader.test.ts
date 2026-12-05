import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pythonCandidates, venvPython } from '../src/reader';

describe("the screen reader's Python", () => {
  it('looks for Python where each OS keeps it, and finds its environment’s', () => {
    expect(pythonCandidates('win32')[0]).toEqual({ cmd: 'py', args: ['-3'] });
    expect(pythonCandidates('darwin')[0]!.cmd).toBe('python3');
    expect(pythonCandidates('linux').map((c) => c.cmd)).toContain('python3');
    expect(venvPython('/d/venv', 'win32')).toBe(path.join('/d/venv', 'Scripts', 'python.exe'));
    expect(venvPython('/d/venv', 'linux')).toBe(path.join('/d/venv', 'bin', 'python'));
  });
});
