export type WeaponId = 'ump9' | 'awm';
export type ScopeType = 'red_dot' | '6x';
export type GrenadeType = 'frag' | 'smoke';

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  magazineSize: number;
  fireIntervalMs: number;
  reloadTimeMs: number;
  damage: number;
  range: number;
  defaultScope: ScopeType;
  boltAction: boolean;
  recoilPitch: number;
  spreadRad: number;
}

export const WEAPON_SPECS: Record<WeaponId, WeaponSpec> = {
  ump9: {
    id: 'ump9',
    name: 'UMP9',
    magazineSize: 30,
    fireIntervalMs: 95,
    reloadTimeMs: 1800,
    damage: 24,
    range: 180,
    defaultScope: 'red_dot',
    boltAction: false,
    recoilPitch: 0.0035,
    spreadRad: 0.009
  },
  awm: {
    id: 'awm',
    name: 'AWM',
    magazineSize: 5,
    fireIntervalMs: 1350, // Bolt-action cycle
    reloadTimeMs: 2600,
    damage: 105,
    range: 420,
    defaultScope: '6x',
    boltAction: true,
    recoilPitch: 0.016,
    spreadRad: 0.0008
  }
};

export const INITIAL_FRAG_GRENADES = 3;
export const INITIAL_SMOKE_GRENADES = 2;
