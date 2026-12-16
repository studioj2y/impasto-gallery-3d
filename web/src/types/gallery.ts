export type WallId = 'north' | 'south' | 'east' | 'west';
export type GalleryMood = 'whitecube' | 'night';
export type InspectLightMode = 'mouse' | 'auto' | 'fixed';

export interface ImpastoMaterialParams {
  pomMm: number;
  shadowStrength: number;
  sssStrength: number;
  clearcoat: number;
}

export interface LabMaterialParams {
  normalAmp: number;
  enablePom: boolean;
  pomMm: number;
  enableSatin: boolean;
  satinStrength: number;
  enableFresnel: boolean;
  fresnelStrength: number;
  enableMicroShadow: boolean;
  microShadowStrength: number;
  enableSss: boolean;
  sssStrength: number;
}

export interface OfflineMapPaths {
  albedo: string;
  normal: string;
  data: string;
}

export interface ArtworkConfig {
  id: string;
  title: string;
  subtitle: string;
  year?: string;
  note?: string;
  mode: 'jpeg' | 'offline';
  source?: string;
  maps?: OfflineMapPaths;
  wall: WallId;
  offsetX: number;
  centerY: number;
  physicalSize: [number, number];
  canvasDepth?: number;
  edgeColor?: string;
  spotKelvin?: number;
  material: ImpastoMaterialParams;
}

export interface DoorConfig {
  id: string;
  label: string;
  wall: WallId;
  offsetX: number;
  width: number;
  height: number;
}

export interface RoomConfig {
  width: number;
  depth: number;
  height: number;
}

export interface GalleryConfig {
  title: string;
  defaultMood: GalleryMood;
  room: RoomConfig;
  spawn: {
    position: [number, number, number];
    lookAt: [number, number, number];
  };
  doors?: DoorConfig[];
  artworks: ArtworkConfig[];
}

export interface ExtractWorkerRequest {
  id: string;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  highFreqWeight: number;
  delightStrength: number;
  canvasGrain: number;
}

export interface ExtractWorkerResponse {
  id: string;
  width: number;
  height: number;
  albedo: Uint8Array;
  normal: Uint8Array;
  data: Uint8Array;
}
