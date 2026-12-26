import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ ipcMain: {} }));
import { dlssTuning } from '../../server/src/dlss';
import { checkArgs, message } from '../src/dlssLive';

describe('the DLSS helper link', () => {
  it('passes on only settings the page may set', () => {
    expect(checkArgs(['in=1920x1080', 'fg=2', 'dll=C:/evil', 'pid=4', '--probe', 7, 'sharpen=0.25'])).toEqual(['in=1920x1080', 'fg=2', 'sharpen=0.25']);
    expect(checkArgs('fg=2')).toEqual([]);
  });
  it('lets every setting the page sends through', () => {
    const args = dlssTuning({ height: 0, upscale: true, model: 12, motion: true, sharpen: 0.35, fps: 180, neural: true, neuralStyle: 2, neuralIntensity: 0.55, neuralTone: 1, neuralStructure: 0, neuralSkin: 0.1, neuralMask: false });
    expect(checkArgs(args)).toEqual(args);
  });
  it('frames messages as type, length, body', () => {
    expect(Buffer.concat(message('S', Buffer.from([1, 2]), Buffer.from([3])))).toEqual(Buffer.from([0x53, 3, 0, 0, 0, 1, 2, 3]));
  });
});
