import { registerPlugin } from '@capacitor/core';
import { isCapacitor } from './platform';

export interface ContactKeyExchangePlugin {
  getStatus(): Promise<{ available: boolean; poweredOn: boolean; platform: string }>;
  startHost(options: {
    offerJson: string;
    peerUserId?: string;
    timeoutMs?: number;
  }): Promise<{ ok: boolean; method: string; peerOfferJson: string }>;
  startJoin(options: {
    offerJson: string;
    peerUserId?: string;
    timeoutMs?: number;
  }): Promise<{ ok: boolean; method: string; peerOfferJson: string }>;
  stop(): Promise<void>;
  addListener(
    eventName: 'hosting' | 'scanning' | 'writeError',
    listener: (event: Record<string, unknown>) => void,
  ): Promise<{ remove: () => void }>;
}

export const NativeContactKeyExchange = registerPlugin<ContactKeyExchangePlugin>('ContactKeyExchange');

export function isNativeKeyExchangeAvailable(): boolean {
  return isCapacitor();
}
