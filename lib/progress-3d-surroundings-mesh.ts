// 3D 타설현황 주변 아스팔트 도로(2단 보도·3D 리본 노면표시) 및 주변 건물 정적 병합 메쉬 빌더.
import * as THREE from 'three';
import type { Point2D } from './progress-3d-cad';
import { mergeLineGeometries, mergeStaticMeshes } from './progress-3d-mesh';
import { buildRoadMarkingBuffers } from './progress-3d-road-markings';
import type { Site3DSurroundings, SurroundRoad } from './progress-3d-surroundings';

export interface SurroundingsFadeUniforms {
  uSurrCamPos: { value: THREE.Vector3 };
  uSurrTargetPos: { value: THREE.Vector3 };
  uSurrCorridorW: { value: number };
  uSurrFrontAlpha: { value: number };
  uSurrFadeEnabled: { value: number };
}

export interface SurroundingsHandles {
  root: THREE.Group;
  roadGroup: THREE.Group;
  buildingGroup: THREE.Group;
  landGroup: THREE.Group;
  hasRoads: boolean;
  hasBuildings: boolean;
  casingMat: THREE.MeshStandardMaterial;
  minorRoadMat: THREE.MeshStandardMaterial;
  majorRoadMat: THREE.MeshStandardMaterial;
  centerLineMat: THREE.MeshStandardMaterial;
  dashLineMat: THREE.MeshStandardMaterial;
  edgeLineMat: THREE.MeshStandardMaterial;
  bldgMat: THREE.MeshStandardMaterial;
  bldgEdgeMat: THREE.LineBasicMaterial;
  bldgFade: SurroundingsFadeUniforms;
  bldgEdgeFade: SurroundingsFadeUniforms;
  parkMat: THREE.MeshStandardMaterial;
  waterMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

function makeShape2D(pts: readonly Point2D[]): THREE.Shape {
  const shape = new THREE.Shape();
  pts.forEach((pt, idx) => {
    if (idx === 0) shape.moveTo(pt[0], pt[1]);
    else shape.lineTo(pt[0], pt[1]);
  });
  shape.closePath();
  return shape;
}

function buildRoadGeometries(roads: readonly SurroundRoad[]): {
  casingGeos: THREE.BufferGeometry[];
  minorGeos: THREE.BufferGeometry[];
  majorGeos: THREE.BufferGeometry[];
} {
  const casingGeos: THREE.BufferGeometry[] = [];
  const minorGeos: THREE.BufferGeometry[] = [];
  const majorGeos: THREE.BufferGeometry[] = [];

  for (const r of roads) {
    const targetGeos = r.major ? majorGeos : minorGeos;
    const yCase = -0.30; // 두께 0.12 -> 상면 -0.24
    const yRoad = r.major ? -0.20 : -0.24; // 두께 0.12 -> 간선 상면 -0.14, 일반 상면 -0.18
    const hw = r.w * 0.5;
    const cw = r.w + 2.4;
    const hcw = cw * 0.5;

    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i];
      const b = r.pts[i + 1];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 0.5) continue;
      const ang = Math.atan2(dy, dx);
      const mx = (a[0] + b[0]) * 0.5;
      const my = (a[1] + b[1]) * 0.5;

      const cg = new THREE.BoxGeometry(len, 0.12, cw);
      cg.rotateY(ang);
      cg.translate(mx, yCase, -my);
      casingGeos.push(cg);
      const ccap = new THREE.CylinderGeometry(hcw, hcw, 0.12, 10);
      ccap.translate(a[0], yCase, -a[1]);
      casingGeos.push(ccap);
      if (i === r.pts.length - 2) {
        const ccapEnd = new THREE.CylinderGeometry(hcw, hcw, 0.12, 10);
        ccapEnd.translate(b[0], yCase, -b[1]);
        casingGeos.push(ccapEnd);
      }

      const g = new THREE.BoxGeometry(len, 0.12, r.w);
      g.rotateY(ang);
      g.translate(mx, yRoad, -my);
      targetGeos.push(g);
      const cap = new THREE.CylinderGeometry(hw, hw, 0.12, 10);
      cap.translate(a[0], yRoad, -a[1]);
      targetGeos.push(cap);
      if (i === r.pts.length - 2) {
        const capEnd = new THREE.CylinderGeometry(hw, hw, 0.12, 10);
        capEnd.translate(b[0], yRoad, -b[1]);
        targetGeos.push(capEnd);
      }
    }
  }

  return { casingGeos, minorGeos, majorGeos };
}

function createMarkingMesh(
  positions: Float32Array,
  mat: THREE.MeshStandardMaterial,
  trackG: <T extends THREE.BufferGeometry>(g: T) => T,
): THREE.Mesh {
  const geo = trackG(new THREE.BufferGeometry());
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const normals = new Float32Array(positions.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

function createFadeUniforms(corridorWidth: number, frontAlpha: number): SurroundingsFadeUniforms {
  return {
    uSurrCamPos: { value: new THREE.Vector3() },
    uSurrTargetPos: { value: new THREE.Vector3() },
    uSurrCorridorW: { value: corridorWidth },
    uSurrFrontAlpha: { value: frontAlpha },
    uSurrFadeEnabled: { value: 1 },
  };
}

/** 카메라와 대상 동 사이(전방 시야 회랑)에 걸리는 주변 건물의 투명도를 부드럽게 낮추는 셰이더 훅을 연결한다. */
function attachCameraFadeShader(
  mat: THREE.Material,
  uniforms: SurroundingsFadeUniforms,
  cacheKey: string,
): void {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = shader => {
    shader.uniforms.uSurrCamPos = uniforms.uSurrCamPos;
    shader.uniforms.uSurrTargetPos = uniforms.uSurrTargetPos;
    shader.uniforms.uSurrCorridorW = uniforms.uSurrCorridorW;
    shader.uniforms.uSurrFrontAlpha = uniforms.uSurrFrontAlpha;
    shader.uniforms.uSurrFadeEnabled = uniforms.uSurrFadeEnabled;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurrWorldPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSurrWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vSurrWorldPos;
uniform vec3 uSurrCamPos;
uniform vec3 uSurrTargetPos;
uniform float uSurrCorridorW;
uniform float uSurrFrontAlpha;
uniform float uSurrFadeEnabled;`,
      )
      .replace(
        '#include <opaque_fragment>',
        `if (uSurrFadeEnabled > 0.5) {
  vec2 surrV = uSurrTargetPos.xz - uSurrCamPos.xz;
  float surrLen = length(surrV);
  if (surrLen > 1.0) {
    vec2 surrDir = surrV / surrLen;
    vec2 surrP = vSurrWorldPos.xz - uSurrCamPos.xz;
    float surrAlong = dot(surrP, surrDir);
    float surrPerp = length(surrP - surrDir * surrAlong);
    float surrAlongMask = smoothstep(-5.0, 20.0, surrAlong) * (1.0 - smoothstep(surrLen * 0.72, surrLen * 1.02, surrAlong));
    float surrLatMask = 1.0 - smoothstep(uSurrCorridorW * 0.55, uSurrCorridorW * 1.25, surrPerp);
    diffuseColor.a = mix(diffuseColor.a, uSurrFrontAlpha, surrAlongMask * surrLatMask);
  }
}
#include <opaque_fragment>`,
      );
  };
}

/** 검증된 주변 OSM 데이터로 아스팔트 도로·주변 건물·공원·하천 3D 그룹을 생성한다. */
export function createSurroundingsMeshes(data: Site3DSurroundings, corridorWidth = 60): SurroundingsHandles {
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const trackG = <T extends THREE.BufferGeometry>(g: T): T => { geos.push(g); return g; };
  const trackM = <T extends THREE.Material>(m: T): T => { mats.push(m); return m; };

  const root = new THREE.Group();
  const roadGroup = new THREE.Group();
  const buildingGroup = new THREE.Group();
  const landGroup = new THREE.Group();
  root.add(landGroup, roadGroup, buildingGroup);

  const casingMat = trackM(new THREE.MeshStandardMaterial({ color: 0x4E5A6E, roughness: 0.92, emissive: new THREE.Color(0x18202C), emissiveIntensity: 0.22 }));
  const minorRoadMat = trackM(new THREE.MeshStandardMaterial({ color: 0x262D3A, roughness: 0.9, emissive: new THREE.Color(0x12161E), emissiveIntensity: 0.35 }));
  const majorRoadMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1F2530, roughness: 0.88, emissive: new THREE.Color(0x0F131A), emissiveIntensity: 0.35 }));
  const centerLineMat = trackM(new THREE.MeshStandardMaterial({
    color: 0xC99A3B,
    roughness: 0.88,
    metalness: 0,
    emissive: new THREE.Color(0x5C4312),
    emissiveIntensity: 0.32,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }));
  const dashLineMat = trackM(new THREE.MeshStandardMaterial({
    color: 0xB8C4D4,
    roughness: 0.88,
    metalness: 0,
    emissive: new THREE.Color(0x3A4556),
    emissiveIntensity: 0.25,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }));
  const edgeLineMat = trackM(new THREE.MeshStandardMaterial({
    color: 0x7E8C9E,
    roughness: 0.88,
    metalness: 0,
    emissive: new THREE.Color(0x283240),
    emissiveIntensity: 0.20,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }));
  const bldgFade = createFadeUniforms(corridorWidth, 0.16);
  const bldgEdgeFade = createFadeUniforms(corridorWidth, 0.12);
  const bldgMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1E2636, roughness: 0.88, transparent: true, opacity: 0.58, depthWrite: false }));
  const bldgEdgeMat = trackM(new THREE.LineBasicMaterial({ color: 0x36435A, transparent: true, opacity: 0.32, depthWrite: false }));
  attachCameraFadeShader(bldgMat, bldgFade, 'surr-bldg-cam-fade-v1');
  attachCameraFadeShader(bldgEdgeMat, bldgEdgeFade, 'surr-edge-cam-fade-v1');
  const parkMat = trackM(new THREE.MeshStandardMaterial({ color: 0x16241F, roughness: 0.95 }));
  const waterMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1B3A54, roughness: 0.48, metalness: 0.12 }));

  if (data.roads.length > 0) {
    const { casingGeos, minorGeos, majorGeos } = buildRoadGeometries(data.roads);
    if (casingGeos.length) {
      const m = new THREE.Mesh(trackG(mergeStaticMeshes(casingGeos)), casingMat);
      m.receiveShadow = true;
      roadGroup.add(m);
    }
    if (minorGeos.length) {
      const m = new THREE.Mesh(trackG(mergeStaticMeshes(minorGeos)), minorRoadMat);
      m.receiveShadow = true;
      roadGroup.add(m);
    }
    if (majorGeos.length) {
      const m = new THREE.Mesh(trackG(mergeStaticMeshes(majorGeos)), majorRoadMat);
      m.receiveShadow = true;
      roadGroup.add(m);
    }
    const markings = buildRoadMarkingBuffers(data.roads);
    if (markings.centerPositions.length > 0) {
      roadGroup.add(createMarkingMesh(markings.centerPositions, centerLineMat, trackG));
    }
    if (markings.dashPositions.length > 0) {
      roadGroup.add(createMarkingMesh(markings.dashPositions, dashLineMat, trackG));
    }
    if (markings.edgePositions.length > 0) {
      roadGroup.add(createMarkingMesh(markings.edgePositions, edgeLineMat, trackG));
    }
  }

  if (data.buildings.length > 0) {
    const solidGeos: THREE.BufferGeometry[] = [];
    const edgeGeos: THREE.BufferGeometry[] = [];
    for (const bl of data.buildings) {
      try {
        const g = new THREE.ExtrudeGeometry(makeShape2D(bl.p), { depth: bl.h, bevelEnabled: false });
        g.rotateX(-Math.PI / 2);
        g.translate(0, -0.32, 0);
        solidGeos.push(g);
        edgeGeos.push(new THREE.EdgesGeometry(g, 25));
      } catch {
        // 퇴화 폴리곤은 무시한다.
      }
    }
    if (solidGeos.length) {
      const mesh = new THREE.Mesh(trackG(mergeStaticMeshes(solidGeos)), bldgMat);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      buildingGroup.add(mesh);
      buildingGroup.add(new THREE.LineSegments(trackG(mergeLineGeometries(edgeGeos)), bldgEdgeMat));
    }
  }

  if (data.parks.length > 0) {
    const pGeos: THREE.BufferGeometry[] = [];
    for (const pk of data.parks) {
      try {
        const g = new THREE.ExtrudeGeometry(makeShape2D(pk.p), { depth: 0.08, bevelEnabled: false });
        g.rotateX(-Math.PI / 2);
        g.translate(0, -0.34, 0);
        pGeos.push(g);
      } catch {
        // 퇴화 폴리곤은 무시한다.
      }
    }
    if (pGeos.length) {
      const m = new THREE.Mesh(trackG(mergeStaticMeshes(pGeos)), parkMat);
      m.receiveShadow = true;
      landGroup.add(m);
    }
  }

  if (data.waters.length > 0) {
    const wGeos: THREE.BufferGeometry[] = [];
    for (const w of data.waters) {
      if (w.closed && w.pts.length >= 3) {
        try {
          const g = new THREE.ExtrudeGeometry(makeShape2D(w.pts), { depth: 0.08, bevelEnabled: false });
          g.rotateX(-Math.PI / 2);
          g.translate(0, -0.33, 0);
          wGeos.push(g);
        } catch {
          // 퇴화 폴리곤은 무시한다.
        }
      } else {
        for (let i = 0; i < w.pts.length - 1; i++) {
          const a = w.pts[i];
          const b = w.pts[i + 1];
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const len = Math.hypot(dx, dy);
          if (len < 0.5) continue;
          const g = new THREE.BoxGeometry(len + w.w * 0.3, 0.08, w.w);
          g.rotateY(Math.atan2(dy, dx));
          g.translate((a[0] + b[0]) * 0.5, -0.33, -(a[1] + b[1]) * 0.5);
          wGeos.push(g);
        }
      }
    }
    if (wGeos.length) {
      const m = new THREE.Mesh(trackG(mergeStaticMeshes(wGeos)), waterMat);
      m.receiveShadow = true;
      landGroup.add(m);
    }
  }

  const dispose = (): void => {
    root.removeFromParent();
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
  };

  return {
    root,
    roadGroup,
    buildingGroup,
    landGroup,
    hasRoads: data.roads.length > 0,
    hasBuildings: data.buildings.length > 0,
    casingMat,
    minorRoadMat,
    majorRoadMat,
    centerLineMat,
    dashLineMat,
    edgeLineMat,
    bldgMat,
    bldgEdgeMat,
    bldgFade,
    bldgEdgeFade,
    parkMat,
    waterMat,
    dispose,
  };
}

/** 테마(다크/라이트)·지하 투시·표시 토글 상태에 맞춰 주변 아스팔트 도로와 주변 건물 스타일을 동기화한다. */
export function syncSurroundingsStyle(
  h: SurroundingsHandles,
  dark: boolean,
  xray: boolean,
  showRoads: boolean,
  showBuildings: boolean,
): void {
  h.casingMat.color.setHex(dark ? 0x4E5A6E : 0xD8D5CD);
  h.casingMat.emissiveIntensity = dark ? 0.22 : 0;
  h.minorRoadMat.color.setHex(dark ? 0x262D3A : 0x787D85);
  h.minorRoadMat.emissive.setHex(dark ? 0x12161E : 0x000000);
  h.minorRoadMat.emissiveIntensity = dark ? 0.35 : 0;
  h.majorRoadMat.color.setHex(dark ? 0x1F2530 : 0x5E646D);
  h.majorRoadMat.emissive.setHex(dark ? 0x0F131A : 0x000000);
  h.majorRoadMat.emissiveIntensity = dark ? 0.35 : 0;
  h.centerLineMat.color.setHex(dark ? 0xC99A3B : 0xE5B124);
  h.centerLineMat.emissive.setHex(dark ? 0x5C4312 : 0x000000);
  h.centerLineMat.emissiveIntensity = dark ? 0.32 : 0;
  h.dashLineMat.color.setHex(dark ? 0xB8C4D4 : 0xECEFF2);
  h.dashLineMat.emissive.setHex(dark ? 0x3A4556 : 0x000000);
  h.dashLineMat.emissiveIntensity = dark ? 0.25 : 0;
  h.edgeLineMat.color.setHex(dark ? 0x7E8C9E : 0xCFD5DC);
  h.edgeLineMat.emissive.setHex(dark ? 0x283240 : 0x000000);
  h.edgeLineMat.emissiveIntensity = dark ? 0.20 : 0;

  h.bldgMat.color.setHex(dark ? 0x1E2636 : 0xDFDDD6);
  h.bldgMat.opacity = dark ? 0.58 : 0.45;
  h.bldgFade.uSurrFrontAlpha.value = dark ? 0.16 : 0.14;
  h.bldgEdgeMat.color.setHex(dark ? 0x36435A : 0xB8B5AC);
  h.bldgEdgeMat.opacity = dark ? 0.32 : 0.30;
  h.bldgEdgeFade.uSurrFrontAlpha.value = dark ? 0.12 : 0.10;
  h.parkMat.color.setHex(dark ? 0x16241F : 0xDCE5D5);
  h.waterMat.color.setHex(dark ? 0x1B3A54 : 0xB8D0E0);

  h.roadGroup.visible = !xray && showRoads;
  h.landGroup.visible = !xray && showRoads;
  h.buildingGroup.visible = !xray && showBuildings;
}

/** 카메라 위치·타깃과 평면도 여부에 맞춰 주변 건물 전방 시야 페이드 uniform을 갱신한다. */
export function syncSurroundingsCamera(
  h: SurroundingsHandles,
  camPos: THREE.Vector3,
  targetPos: THREE.Vector3,
  planMode: boolean,
): void {
  const enabled = planMode ? 0 : 1;
  h.bldgFade.uSurrCamPos.value.copy(camPos);
  h.bldgFade.uSurrTargetPos.value.copy(targetPos);
  h.bldgFade.uSurrFadeEnabled.value = enabled;
  h.bldgEdgeFade.uSurrCamPos.value.copy(camPos);
  h.bldgEdgeFade.uSurrTargetPos.value.copy(targetPos);
  h.bldgEdgeFade.uSurrFadeEnabled.value = enabled;
}
