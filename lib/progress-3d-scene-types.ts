// 3D 타설현황 씬 오케스트레이터와 하위 모듈(카메라·갱신·입력·캡처)이 공유하는 타입·컨텍스트·상수.
import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  CameraPose3D,
  Progress3DMode,
  Progress3DSun,
  Progress3DTheme,
  Resolved3DScene,
  Site3DSurroundings,
} from './progress-3d';
import type { Progress3DExportOptions } from './progress-3d-export';
import type {
  createBuildingMeshes,
  EnvironmentHandles,
  FloorMeshEntry,
} from './progress-3d-mesh';
import type { DomPinEntry, DomTooltipController } from './progress-3d-overlay';
import type { SurroundingsHandles } from './progress-3d-surroundings-mesh';

export type CameraPreset = 'hero' | 'se' | 'focus' | 'top';

export interface Progress3DViewState {
  basis: string;
  mode: Progress3DMode;
  theme: Progress3DTheme;
  sun: Progress3DSun;
  xray: boolean;
  showContext: boolean;
  showWire: boolean;
  showLabels: boolean;
  showSurroundRoads: boolean;
  showSurroundBuildings: boolean;
  playing?: boolean;
}

export interface Progress3DController {
  update: (next: Progress3DViewState) => { usedMonths: [string, string][] };
  setSurroundings: (data: Site3DSurroundings | null) => void;
  setCameraPreset: (preset: CameraPreset) => void;
  focusBuilding: (buildingId: string) => void;
  alignNorth: () => void;
  getCameraPose: () => CameraPose3D;
  exportPng: (options: Progress3DExportOptions) => string | null;
  dispose: () => void;
}

export interface Progress3DSceneCallbacks {
  initialCameraPose?: CameraPose3D | null;
  onManualCamera?: () => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
  labelsContainer?: HTMLElement | null;
  tooltipElement?: HTMLElement | null;
  compassElement?: HTMLElement | null;
}

export interface SceneMaterials {
  pouredMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshStandardMaterial;
  wireEdgeMat: THREE.LineBasicMaterial;
  pouredLineMat: THREE.LineBasicMaterial;
  pouredMajorLineMat: THREE.LineBasicMaterial;
  basementLineMat: THREE.LineBasicMaterial;
  contextMat: THREE.MeshStandardMaterial;
  contextEdgeMat: THREE.LineBasicMaterial;
}

export interface ViewportMetrics {
  viewW: number;
  viewH: number;
  rectLeft: number;
  rectTop: number;
  rectW: number;
  rectH: number;
}

export interface CameraAnimationState {
  t0: number;
  dur: number;
  p0: THREE.Vector3;
  p1: THREE.Vector3;
  t0v: THREE.Vector3;
  t1v: THREE.Vector3;
}

export interface PlanViewState {
  mode: boolean;
  halfW: number;
  halfH: number;
  centerX: number;
  centerZ: number;
}

export type BuiltBuildingMeshes = ReturnType<typeof createBuildingMeshes>;

export interface SceneRuntime {
  container: HTMLElement;
  data: Resolved3DScene;
  callbacks: Progress3DSceneCallbacks;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  sceneFog: THREE.Fog;
  camera: THREE.PerspectiveCamera;
  orthoCamera: THREE.OrthographicCamera;
  controls: OrbitControls;
  hemiLight: THREE.HemisphereLight;
  sunLight: THREE.DirectionalLight;
  materials: SceneMaterials;
  env: EnvironmentHandles;
  surroundings: SurroundingsHandles | null;
  built: BuiltBuildingMeshes;
  domPins: DomPinEntry[] | null;
  domTooltip: DomTooltipController | null;
  getMonthColor: (hex: string, dark: boolean) => THREE.Color;
  maxBasementDepth: number;
  baseMaxDistance: number;
  maxPanRadius: number;
  maxTargetY: number;
  metrics: ViewportMetrics;
  syncViewportMetrics: () => void;
  projVec: THREE.Vector3;
  currentView: Progress3DViewState;
  plan: PlanViewState;
  hoveredEntry: FloorMeshEntry | null;
  pendingClientX: number;
  pendingClientY: number;
  camAnim: CameraAnimationState | null;
  pointerDown: boolean;
  wheelZoomRemaining: number;
  wheelZoomNdcX: number;
  wheelZoomNdcY: number;
  lastShadowUpdateAt: number;
  pendingShadowUpdate: boolean;
  contextLost: boolean;
  disposed: boolean;
}

export const WHEEL_ZOOM_STEP_PER_100PX = 0.175;
export const WHEEL_ZOOM_DECAY_RATE = 9.5;
export const WHEEL_ZOOM_EPSILON = 0.0003;
export const WHEEL_ZOOM_MAX_REMAINING = 1.4;
export const ORBIT_DAMPING_RATE = 2.7;
export const ORBIT_ROTATE_SPEED = 1.1;
export const DEFAULT_MAX_POLAR_ANGLE = Math.PI / 2 - 0.04;
export const XRAY_MAX_POLAR_ANGLE = (115 * Math.PI) / 180;
export const DEFAULT_MIN_CAM_Y = 4;

export function computeTargetPixelRatio(width: number): number {
  return Math.min(window.devicePixelRatio || 1, width <= 760 ? 1.5 : 2);
}
