// 3D 타설현황 주변 아스팔트 도로(2단 보도·중앙선·점선) 및 주변 건물 정적 병합 메쉬 빌더.
import * as THREE from 'three';
import type { Point2D } from './progress-3d-cad';
import { mergeLineGeometries, mergeStaticMeshes } from './progress-3d-mesh';
import type { Site3DSurroundings, SurroundRoad } from './progress-3d-surroundings';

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
  centerLineMat: THREE.LineBasicMaterial;
  dashLineMat: THREE.LineBasicMaterial;
  bldgMat: THREE.MeshStandardMaterial;
  bldgEdgeMat: THREE.LineBasicMaterial;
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
  centerPts: number[];
  dashPts: number[];
} {
  const casingGeos: THREE.BufferGeometry[] = [];
  const minorGeos: THREE.BufferGeometry[] = [];
  const majorGeos: THREE.BufferGeometry[] = [];
  const centerPts: number[] = [];
  const dashPts: number[] = [];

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

      if (r.major) {
        const ly = -0.10;
        centerPts.push(a[0], ly, -a[1], b[0], ly, -b[1]);
        if (r.w >= 12 && len >= 10) {
          const ux = dx / len;
          const uy = dy / len;
          const nx = -uy * (r.w * 0.24);
          const ny = ux * (r.w * 0.24);
          for (let d = 4; d + 5.5 <= len - 4; d += 12) {
            const x1 = a[0] + ux * d;
            const y1 = a[1] + uy * d;
            const x2 = a[0] + ux * (d + 5.5);
            const y2 = a[1] + uy * (d + 5.5);
            dashPts.push(x1 + nx, ly, -(y1 + ny), x2 + nx, ly, -(y2 + ny));
            dashPts.push(x1 - nx, ly, -(y1 - ny), x2 - nx, ly, -(y2 - ny));
          }
        }
      }
    }
  }

  return { casingGeos, minorGeos, majorGeos, centerPts, dashPts };
}

/** 검증된 주변 OSM 데이터로 아스팔트 도로·주변 건물·공원·하천 3D 그룹을 생성한다. */
export function createSurroundingsMeshes(data: Site3DSurroundings): SurroundingsHandles {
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
  const centerLineMat = trackM(new THREE.LineBasicMaterial({ color: 0xD4A44C, transparent: true, opacity: 0.85 }));
  const dashLineMat = trackM(new THREE.LineBasicMaterial({ color: 0xCBD5E1, transparent: true, opacity: 0.45 }));
  const bldgMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1E2636, roughness: 0.88, transparent: true, opacity: 0.72 }));
  const bldgEdgeMat = trackM(new THREE.LineBasicMaterial({ color: 0x36435A, transparent: true, opacity: 0.38 }));
  const parkMat = trackM(new THREE.MeshStandardMaterial({ color: 0x16241F, roughness: 0.95 }));
  const waterMat = trackM(new THREE.MeshStandardMaterial({ color: 0x1B3A54, roughness: 0.48, metalness: 0.12 }));

  if (data.roads.length > 0) {
    const { casingGeos, minorGeos, majorGeos, centerPts, dashPts } = buildRoadGeometries(data.roads);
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
    if (centerPts.length) {
      const g = trackG(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.Float32BufferAttribute(centerPts, 3));
      roadGroup.add(new THREE.LineSegments(g, centerLineMat));
    }
    if (dashPts.length) {
      const g = trackG(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.Float32BufferAttribute(dashPts, 3));
      roadGroup.add(new THREE.LineSegments(g, dashLineMat));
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
    bldgMat,
    bldgEdgeMat,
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
  h.centerLineMat.color.setHex(dark ? 0xD4A44C : 0xEAB308);
  h.centerLineMat.opacity = dark ? 0.85 : 0.90;
  h.dashLineMat.color.setHex(dark ? 0xCBD5E1 : 0xF8FAFC);
  h.dashLineMat.opacity = dark ? 0.45 : 0.72;

  h.bldgMat.color.setHex(dark ? 0x1E2636 : 0xDFDDD6);
  h.bldgMat.opacity = dark ? 0.72 : 0.65;
  h.bldgEdgeMat.color.setHex(dark ? 0x36435A : 0xB8B5AC);
  h.bldgEdgeMat.opacity = dark ? 0.38 : 0.45;
  h.parkMat.color.setHex(dark ? 0x16241F : 0xDCE5D5);
  h.waterMat.color.setHex(dark ? 0x1B3A54 : 0xB8D0E0);

  h.roadGroup.visible = !xray && showRoads;
  h.landGroup.visible = !xray && showRoads;
  h.buildingGroup.visible = !xray && showBuildings;
}
