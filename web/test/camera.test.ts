import { describe, expect, it } from 'vitest';
import { cameraOrder } from '../src/components/MatchScreen';

const cam = (deviceId: string, label: string) => ({ deviceId, label });
const webcam = cam('w', 'Logitech HD Webcam C525');
const obs = cam('o', 'OBS Virtual Camera');
const card = cam('c', 'USB3.0 HD Video Capture');

describe('cameraOrder', () => {
  it('tries the picked camera first, then falls back to the rest', () => {
    expect(cameraOrder([webcam, obs, card], 'o').map((d) => d.deviceId)).toEqual(['o', 'c', 'w']);
  });

  it('never picks a virtual camera on its own', () => {
    expect(cameraOrder([obs, webcam], '')[0]).toBe(webcam);
    expect(cameraOrder([obs, webcam, card], 'gone')[0]).toBe(card);
  });
});
