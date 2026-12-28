import type { View } from './types.ts';

export interface HostInfo {
  addresses: { name: string; address: string }[];
  address: string | null;
  base: string;
  joinUrl: string;
  qr: string;
  phoneSeen: boolean;
  /** Whether answers can also be matched by meaning. */
  meaning: boolean;
  /** Whether a language model judges what the other steps cannot place. */
  judge: boolean;
  pack: { file: string; name: string; questions: number; samplePoints: boolean; files: string[] };
}
export interface HostState { view: View; host: HostInfo }
export interface PhoneState { view: View | null; open: boolean }
