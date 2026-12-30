import * as THREE from 'three';
import {
  BUILDING_CATALOG,
  BuildingTypeId,
} from './BuildingCatalog';
import {
  BuildingInteriorBlueprint,
  InteriorFurniture,
} from './InteriorLayoutBuilder';
import { ProceduralMaterials } from '../graphics/ProceduralMaterials';
import { createCutawayMaterial, CutawayUniformHandle } from '../graphics/shaders/CutawayArchShader';
import { createInteriorParallaxMaterial } from '../graphics/shaders/InteriorParallaxShader';
import { createFoliageWindMaterial } from '../graphics/shaders/FoliageWindShader';
import { SeededRng } from '../core/SeededRng';
import { CutawayComputedState } from './ArchitecturalCutaway';

export interface BuiltBuildingVisual {
  buildingId: string;
  typeId: BuildingTypeId;
  root: THREE.Group;
  exteriorGroup: THREE.Group;
  roofGroup: THREE.Group;
  interiorGroup: THREE.Group;
  floorGroups: THREE.Group[];
  parallaxMeshes: THREE.Mesh[];
  parallaxMaterials: THREE.ShaderMaterial[];
  cutawayUniforms: CutawayUniformHandle[];
  interiorLightMeshes: THREE.Mesh[];
  interiorLightMaterials: THREE.MeshStandardMaterial[];
  signMaterial: THREE.MeshStandardMaterial | null;
  stockDependentGroups: THREE.Object3D[];
  animatedParts: Array<{ object: THREE.Object3D; mode: 'spin_y' | 'bob' | 'pulse'; phase: number }>;
  chimneyWorldOffset: THREE.Vector3 | null;
  doorIndicatorMesh: THREE.Mesh | null;
  dispose: () => void;
}

/**
 * Constructs realistic low-poly AAA 3D buildings with real window openings,
 * transparent PBR glass, pitched/sawtooth/dome roofs, wind-animated awnings
 * and trees, full 3D furnished interiors from BuildingInteriorBlueprint,
 * cutaway shader uniforms, and distant InteriorParallaxShader LOD planes.
 */
export function buildBuildingVisual(
  blueprint: BuildingInteriorBlueprint,
  materials: ProceduralMaterials,
  worldX: number,
  worldY: number,
  worldZ: number,
  rotY: number,
  seed: number,
): BuiltBuildingVisual {
  const def = BUILDING_CATALOG[blueprint.typeId];
  const rng = new SeededRng(seed);
  const root = new THREE.Group();
  root.name = `Building_${blueprint.buildingId}`;
  root.position.set(worldX, worldY, worldZ);
  root.rotation.y = rotY;
  root.userData.buildingId = blueprint.buildingId;
  root.userData.typeId = blueprint.typeId;

  const exteriorGroup = new THREE.Group();
  const roofGroup = new THREE.Group();
  const interiorGroup = new THREE.Group();
  const floorGroups: THREE.Group[] = [];
  const parallaxMeshes: THREE.Mesh[] = [];
  const parallaxMaterials: THREE.ShaderMaterial[] = [];
  const cutawayUniforms: CutawayUniformHandle[] = [];
  const interiorLightMeshes: THREE.Mesh[] = [];
  const interiorLightMaterials: THREE.MeshStandardMaterial[] = [];
  const stockDependentGroups: THREE.Object3D[] = [];
  const animatedParts: BuiltBuildingVisual['animatedParts'] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };

  root.add(exteriorGroup);
  root.add(roofGroup);
  root.add(interiorGroup);

  const W = def.footprintW;
  const D = def.footprintD;
  const totalH = blueprint.floorCount * blueprint.floorHeight;
  const wallColor = rng.pick(def.wallPalettes);
  const wallThick = 0.24;

  // Center point in world space passed to cutaway shader for camera-facing wall dissolve.
  const worldCenter = new THREE.Vector3(worldX, worldY + totalH * 0.45, worldZ);

  const useBrick = blueprint.typeId === 'factory' || (blueprint.typeId === 'apartment' && rng.chance(0.45));
  const wallCut = createCutawayMaterial({
    color: wallColor,
    roughness: useBrick ? 0.86 : 0.78,
    map: useBrick ? materials.textures.brickMap : null,
    bumpMap: useBrick ? materials.textures.brickBump : materials.textures.stuccoBump,
    bumpScale: 0.045,
    isFrontWall: true,
    doubleSided: true,
  });
  wallCut.uniforms.uBuildingCenter.value.copy(worldCenter);
  cutawayUniforms.push(wallCut.uniforms);
  trackMat(wallCut.material);

  const trimCut = createCutawayMaterial({
    color: 0xdfe4e8,
    roughness: 0.72,
    isFrontWall: false,
    doubleSided: true,
  });
  trimCut.uniforms.uBuildingCenter.value.copy(worldCenter);
  cutawayUniforms.push(trimCut.uniforms);
  trackMat(trimCut.material);

  const roofCut = createCutawayMaterial({
    color: def.roofColor,
    roughness: 0.82,
    bumpMap: materials.textures.roofTileBump,
    bumpScale: 0.06,
    isRoof: true,
    doubleSided: true,
  });
  roofCut.uniforms.uBuildingCenter.value.copy(worldCenter);
  cutawayUniforms.push(roofCut.uniforms);
  trackMat(roofCut.material);

  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: def.accentColor,
      roughness: 0.52,
      metalness: 0.14,
    }),
  );

  // Foundation plinth / lot apron.
  const lotMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: blueprint.typeId === 'park' ? 0x4b7444 : 0xadb5bd,
      roughness: 0.9,
      metalness: 0.02,
      bumpMap: blueprint.typeId === 'park' ? null : materials.textures.sidewalkBump,
      bumpScale: 0.02,
    }),
  );
  const apron = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W + 1.0, 0.14, D + 1.0)), lotMat);
  apron.position.y = 0.07;
  apron.receiveShadow = true;
  exteriorGroup.add(apron);

  if (blueprint.typeId === 'park') {
    buildParkVisual(
      blueprint,
      exteriorGroup,
      interiorGroup,
      floorGroups,
      animatedParts,
      trackGeo,
      trackMat,
    );
    return {
      buildingId: blueprint.buildingId,
      typeId: blueprint.typeId,
      root,
      exteriorGroup,
      roofGroup,
      interiorGroup,
      floorGroups,
      parallaxMeshes,
      parallaxMaterials,
      cutawayUniforms,
      interiorLightMeshes,
      interiorLightMaterials,
      signMaterial: null,
      stockDependentGroups,
      animatedParts,
      chimneyWorldOffset: null,
      doorIndicatorMesh: null,
      dispose: () => {
        ownedGeometries.forEach((g) => g.dispose());
        ownedMaterials.forEach((m) => m.dispose());
      },
    };
  }

  // Front entrance doorstep & welcome mat.
  const stepMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(2.1, 0.18, 0.9)),
    materials.curbMat,
  );
  stepMesh.position.set(0, 0.09, D * 0.5 + 0.35);
  stepMesh.castShadow = true;
  stepMesh.receiveShadow = true;
  exteriorGroup.add(stepMesh);

  // Build exterior walls floor-by-floor with TRUE pierced window & door openings.
  const addCutawayBox = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    castShadow = true,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  for (let f = 0; f < blueprint.floorCount; f += 1) {
    const fh = blueprint.floorHeight;
    const baseY = f * fh;
    const floorGroup = new THREE.Group();
    floorGroup.name = `Floor_${f}`;
    floorGroups.push(floorGroup);
    interiorGroup.add(floorGroup);

    const floorBp = blueprint.floors[f];
    if (floorBp) {
      // Interior floor slab with procedural wood / tile / concrete texture.
      const slabMat =
        floorBp.floorStyle === 'wood'
          ? materials.woodFloorMat
          : floorBp.floorStyle === 'tile'
            ? materials.tileFloorMat
            : materials.concreteFloorMat;
      const slab = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(W - wallThick * 1.4, 0.16, D - wallThick * 1.4)),
        slabMat,
      );
      slab.position.set(0, baseY + 0.08, 0);
      slab.receiveShadow = true;
      floorGroup.add(slab);

      // Interior partition walls.
      for (const part of floorBp.partitions) {
        const pm = addCutawayBox(
          floorGroup,
          part.w,
          part.h,
          part.d,
          part.lx,
          part.ly + part.h * 0.5,
          part.lz,
          trimCut.material,
          false,
        );
        pm.receiveShadow = true;
      }

      // Real 3D furniture items.
      for (const item of floorBp.furniture) {
        const obj = buildFurnitureMesh(item, materials, trackGeo, trackMat, animatedParts, rng);
        floorGroup.add(obj);
        if (item.stockDependent) {
          stockDependentGroups.push(obj.userData.stockGroup as THREE.Object3D);
        }
        if (item.kind === 'ceiling_lamp') {
          const lampBulb = obj.userData.bulbMesh as THREE.Mesh | undefined;
          const lampMat = obj.userData.bulbMaterial as THREE.MeshStandardMaterial | undefined;
          if (lampBulb && lampMat) {
            interiorLightMeshes.push(lampBulb);
            interiorLightMaterials.push(lampMat);
          }
        }
      }
    }

    // Perimeter facade walls with real recessed windows!
    const winW = blueprint.typeId === 'market' || blueprint.typeId === 'cafe' ? 2.15 : 1.55;
    const winH = blueprint.typeId === 'market' || blueprint.typeId === 'cafe' ? 1.85 : 1.38;
    const winBottom = blueprint.typeId === 'market' || blueprint.typeId === 'cafe' ? 0.42 : 0.92;
    const winTop = baseY + winBottom + winH;
    const pierZ = (D - wallThick) * 0.5;
    const pierX = (W - wallThick) * 0.5;

    // Front (+Z) wall: center doorway on ground floor, panoramic glass flanking it.
    if (f === 0) {
      const doorW = 1.28;
      const doorH = 2.22;
      // Top header across full front facade
      addCutawayBox(exteriorGroup, W, fh - doorH, wallThick, 0, baseY + doorH + (fh - doorH) * 0.5, pierZ, wallCut.material);
      // Left & right side piers leaving doorway + wide storefront/living windows open
      const sideSpan = (W - doorW) * 0.5;
      const lowerWinH = winBottom;
      addCutawayBox(exteriorGroup, sideSpan, lowerWinH, wallThick, -(doorW * 0.5 + sideSpan * 0.5), baseY + lowerWinH * 0.5, pierZ, wallCut.material);
      addCutawayBox(exteriorGroup, sideSpan, lowerWinH, wallThick, doorW * 0.5 + sideSpan * 0.5, baseY + lowerWinH * 0.5, pierZ, wallCut.material);
      // Outer corner columns
      addCutawayBox(exteriorGroup, 0.72, doorH - lowerWinH, wallThick, -(W * 0.5 - 0.36), baseY + lowerWinH + (doorH - lowerWinH) * 0.5, pierZ, wallCut.material);
      addCutawayBox(exteriorGroup, 0.72, doorH - lowerWinH, wallThick, W * 0.5 - 0.36, baseY + lowerWinH + (doorH - lowerWinH) * 0.5, pierZ, wallCut.material);
      // Door jamb pillars
      addCutawayBox(exteriorGroup, 0.34, doorH - lowerWinH, wallThick, -(doorW * 0.5 + 0.17), baseY + lowerWinH + (doorH - lowerWinH) * 0.5, pierZ, wallCut.material);
      addCutawayBox(exteriorGroup, 0.34, doorH - lowerWinH, wallThick, doorW * 0.5 + 0.17, baseY + lowerWinH + (doorH - lowerWinH) * 0.5, pierZ, wallCut.material);

      // Transparent PBR glass panes flanking the door.
      const paneW = sideSpan - 0.72 - 0.34;
      if (paneW > 0.4) {
        const glassH = doorH - lowerWinH;
        const leftPane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(paneW, glassH)), materials.glassExteriorMat);
        leftPane.position.set(-(doorW * 0.5 + 0.34 + paneW * 0.5), baseY + lowerWinH + glassH * 0.5, pierZ + 0.02);
        exteriorGroup.add(leftPane);

        const rightPane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(paneW, glassH)), materials.glassExteriorMat);
        rightPane.position.set(doorW * 0.5 + 0.34 + paneW * 0.5, baseY + lowerWinH + glassH * 0.5, pierZ + 0.02);
        exteriorGroup.add(rightPane);
      }
    } else {
      // Upper floor front wall with twin framed windows.
      buildWallWithTwoWindows(
        exteriorGroup,
        W,
        fh,
        wallThick,
        baseY,
        pierZ,
        true,
        winW,
        winH,
        winBottom,
        wallCut.material,
        trimCut.material,
        materials.glassExteriorMat,
        addCutawayBox,
        trackGeo,
      );
    }

    // Back (-Z) wall with real windows.
    buildWallWithTwoWindows(
      exteriorGroup,
      W,
      fh,
      wallThick,
      baseY,
      -pierZ,
      true,
      winW * 0.85,
      winH * 0.9,
      winBottom,
      wallCut.material,
      trimCut.material,
      materials.glassExteriorMat,
      addCutawayBox,
      trackGeo,
    );

    // Side (-X, +X) walls with real windows.
    buildWallWithTwoWindows(
      exteriorGroup,
      D,
      fh,
      wallThick,
      baseY,
      -pierX,
      false,
      winW * 0.82,
      winH * 0.9,
      winBottom,
      wallCut.material,
      trimCut.material,
      materials.glassExteriorMat,
      addCutawayBox,
      trackGeo,
    );
    buildWallWithTwoWindows(
      exteriorGroup,
      D,
      fh,
      wallThick,
      baseY,
      pierX,
      false,
      winW * 0.82,
      winH * 0.9,
      winBottom,
      wallCut.material,
      trimCut.material,
      materials.glassExteriorMat,
      addCutawayBox,
      trackGeo,
    );

    // Horizontal architectural stringcourse / cornice band between floors.
    addCutawayBox(exteriorGroup, W + 0.24, 0.16, D + 0.24, 0, baseY + fh, 0, trimCut.material, true);

    // Apartment / Level 2+ exterior balcony accent.
    if ((blueprint.typeId === 'apartment' || blueprint.typeId === 'house') && f > 0) {
      addCutawayBox(exteriorGroup, 2.8, 0.12, 0.85, 0, baseY + 0.08, D * 0.5 + 0.36, trimCut.material);
      const rail = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.8, 0.65, 0.06)), materials.metalDarkMat);
      rail.position.set(0, baseY + 0.45, D * 0.5 + 0.76);
      exteriorGroup.add(rail);
    }

    // Distant LOD InteriorParallaxShader planes (hidden when real 3D interior is active).
    if (f >= 0) {
      const pMat = createInteriorParallaxMaterial({
        roomsX: Math.max(2, Math.round(W / 2.6)),
        roomsY: 1,
        seed: seed + f * 31,
        lightTint: blueprint.typeId === 'office' || blueprint.typeId === 'clinic' ? 0xdbeeff : 0xffd28a,
        opacity: 1.0,
      });
      trackMat(pMat);
      parallaxMaterials.push(pMat);
      const pHeight = Math.max(1.1, winTop - (baseY + winBottom));
      const planeGeo = trackGeo(new THREE.PlaneGeometry(W - 0.9, pHeight));
      const frontOverlay = new THREE.Mesh(planeGeo, pMat);
      frontOverlay.position.set(0, baseY + winBottom + pHeight * 0.5, D * 0.5 + 0.06);
      frontOverlay.visible = false;
      exteriorGroup.add(frontOverlay);
      parallaxMeshes.push(frontOverlay);
    }
  }

  // Market & Cafe wind-animated striped awning!
  if (blueprint.typeId === 'market' || blueprint.typeId === 'cafe') {
    const awningMat = trackMat(
      createFoliageWindMaterial({
        color: blueprint.typeId === 'market' ? 0x2f9e73 : 0xc97435,
        roughness: 0.84,
        swayScale: 0.36,
        heightMask: 0.25,
        doubleSided: true,
        flatShading: false,
      }),
    );
    const awning = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W - 0.8, 0.09, 1.45)), awningMat);
    awning.position.set(0, 2.55, D * 0.5 + 0.62);
    awning.rotation.x = 0.28;
    awning.castShadow = true;
    exteriorGroup.add(awning);
  }

  // City Hall neoclassical portico columns.
  if (blueprint.typeId === 'city_hall') {
    const colOffsets = [-2.4, -1.2, 1.2, 2.4];
    for (const cx of colOffsets) {
      const col = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.28, blueprint.floorHeight * 1.45, 10)), trimCut.material);
      col.position.set(cx, blueprint.floorHeight * 0.72, D * 0.5 + 0.52);
      col.castShadow = true;
      exteriorGroup.add(col);
    }
  }

  // Glowing HDR signage bar for commercial & public services (pops gently with selective Bloom).
  let signMaterial: THREE.MeshStandardMaterial | null = null;
  if (def.emissiveSignColor !== undefined) {
    signMaterial = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1b222a,
        emissive: def.emissiveSignColor,
        emissiveIntensity: 1.35,
        roughness: 0.3,
        metalness: 0.4,
      }),
    );
    const signBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W * 0.46, 0.38, 0.16)), signMaterial);
    signBar.position.set(0, totalH - 0.35, D * 0.5 + 0.18);
    exteriorGroup.add(signBar);

    if (blueprint.typeId === 'clinic') {
      // Crisp glowing medical cross emblem.
      const vBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.18, 0.72, 0.18)), signMaterial);
      vBar.position.set(0, totalH + 0.52, D * 0.5 + 0.18);
      exteriorGroup.add(vBar);
      const hBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.72, 0.18, 0.18)), signMaterial);
      hBar.position.set(0, totalH + 0.52, D * 0.5 + 0.18);
      exteriorGroup.add(hBar);
    }
  }

  // Roof architectural cap placed in `roofGroup` so Cutaway cleanly dissolves it.
  let chimneyWorldOffset: THREE.Vector3 | null = null;
  switch (def.roofStyle) {
    case 'gable': {
      const ridgeH = 1.95;
      const shape = new THREE.Shape();
      shape.moveTo(-(W * 0.5 + 0.45), 0);
      shape.lineTo(0, ridgeH);
      shape.lineTo(W * 0.5 + 0.45, 0);
      shape.closePath();
      const geo = trackGeo(new THREE.ExtrudeGeometry(shape, { depth: D + 0.7, bevelEnabled: false }));
      geo.translate(0, 0, -(D + 0.7) * 0.5);
      const gable = new THREE.Mesh(geo, roofCut.material);
      gable.position.y = totalH + 0.04;
      gable.castShadow = true;
      gable.receiveShadow = true;
      roofGroup.add(gable);

      // Cozy residential chimney.
      const chim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.72, 1.55, 0.72)), trimCut.material);
      chim.position.set(W * 0.25, totalH + 1.4, -D * 0.18);
      chim.castShadow = true;
      roofGroup.add(chim);
      break;
    }
    case 'hip': {
      const hip = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(Math.max(W, D) * 0.74, 1.85, 4)), roofCut.material);
      hip.rotation.y = Math.PI * 0.25;
      hip.position.y = totalH + 0.94;
      hip.castShadow = true;
      hip.receiveShadow = true;
      roofGroup.add(hip);
      break;
    }
    case 'sawtooth': {
      const teeth = 3;
      const toothW = W / teeth;
      for (let i = 0; i < teeth; i += 1) {
        const s = new THREE.Shape();
        s.moveTo(0, 0);
        s.lineTo(toothW, 0);
        s.lineTo(toothW, 1.45);
        s.closePath();
        const g = trackGeo(new THREE.ExtrudeGeometry(s, { depth: D + 0.2, bevelEnabled: false }));
        g.translate(-W * 0.5 + i * toothW, 0, -(D + 0.2) * 0.5);
        const m = new THREE.Mesh(g, roofCut.material);
        m.position.y = totalH + 0.04;
        m.castShadow = true;
        roofGroup.add(m);
      }
      // Tall industrial smokestack with volumetric smoke emitter hook!
      const stack = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.45, 0.68, 4.4, 10)),
        trimCut.material,
      );
      stack.position.set(W * 0.34, totalH + 2.2, -D * 0.26);
      stack.castShadow = true;
      exteriorGroup.add(stack);
      const band = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.49, 0.51, 0.45, 10)),
        accentMat,
      );
      band.position.set(W * 0.34, totalH + 3.7, -D * 0.26);
      exteriorGroup.add(band);
      chimneyWorldOffset = new THREE.Vector3(W * 0.34, totalH + 4.5, -D * 0.26);
      break;
    }
    case 'civic_dome': {
      const deck = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W + 0.5, 0.32, D + 0.5)), roofCut.material);
      deck.position.y = totalH + 0.16;
      deck.castShadow = true;
      roofGroup.add(deck);
      const drum = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(2.1, 2.25, 1.25, 16)), trimCut.material);
      drum.position.y = totalH + 0.9;
      drum.castShadow = true;
      roofGroup.add(drum);
      const dome = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(2.05, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.5)), roofCut.material);
      dome.position.y = totalH + 1.5;
      dome.castShadow = true;
      roofGroup.add(dome);
      // Flagpole + wind-animated municipal banner.
      const pole = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.05, 0.06, 2.8, 6)), materials.metalBrushedMat);
      pole.position.set(0, totalH + 4.75, 0);
      roofGroup.add(pole);
      const flagMat = trackMat(
        createFoliageWindMaterial({
          color: 0x34d399,
          swayScale: 1.45,
          heightMask: 0.9,
          doubleSided: true,
        }),
      );
      const flag = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(1.4, 0.72, 4, 2)), flagMat);
      flag.position.set(0.7, totalH + 5.75, 0);
      roofGroup.add(flag);
      break;
    }
    case 'flat_parapet':
    default: {
      const slab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W + 0.2, 0.26, D + 0.2)), roofCut.material);
      slab.position.y = totalH + 0.13;
      slab.castShadow = true;
      slab.receiveShadow = true;
      roofGroup.add(slab);
      // Parapet rim walls for realistic silhouette.
      const rimH = 0.42;
      addCutawayBox(roofGroup, W + 0.3, rimH, 0.2, 0, totalH + 0.34, D * 0.5 + 0.05, trimCut.material);
      addCutawayBox(roofGroup, W + 0.3, rimH, 0.2, 0, totalH + 0.34, -(D * 0.5 + 0.05), trimCut.material);
      addCutawayBox(roofGroup, 0.2, rimH, D, W * 0.5 + 0.05, totalH + 0.34, 0, trimCut.material);
      addCutawayBox(roofGroup, 0.2, rimH, D, -(W * 0.5 + 0.05), totalH + 0.34, 0, trimCut.material);
      // Rooftop HVAC unit / solar array details.
      if (blueprint.typeId === 'power_plant') {
        for (let r = -1; r <= 1; r += 1) {
          const panel = new THREE.Mesh(
            trackGeo(new THREE.BoxGeometry(2.1, 0.08, 4.8)),
            trackMat(new THREE.MeshStandardMaterial({ color: 0x163252, roughness: 0.22, metalness: 0.8 })),
          );
          panel.position.set(r * 2.5, totalH + 0.65, 0);
          panel.rotation.z = -0.22;
          panel.castShadow = true;
          roofGroup.add(panel);
        }
      } else if (blueprint.typeId === 'water_tower') {
        const tank = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(2.05, 2.05, 2.6, 14)),
          roofCut.material,
        );
        tank.position.set(0, totalH + 2.4, 0);
        tank.castShadow = true;
        roofGroup.add(tank);
        const cap = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(2.25, 0.9, 14)), trimCut.material);
        cap.position.set(0, totalH + 4.15, 0);
        roofGroup.add(cap);
      } else {
        const hvac = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.5, 0.72, 1.3)), materials.metalBrushedMat);
        hvac.position.set(-W * 0.22, totalH + 0.62, -D * 0.18);
        hvac.castShadow = true;
        roofGroup.add(hvac);
      }
      break;
    }
  }

  return {
    buildingId: blueprint.buildingId,
    typeId: blueprint.typeId,
    root,
    exteriorGroup,
    roofGroup,
    interiorGroup,
    floorGroups,
    parallaxMeshes,
    parallaxMaterials,
    cutawayUniforms,
    interiorLightMeshes,
    interiorLightMaterials,
    signMaterial,
    stockDependentGroups,
    animatedParts,
    chimneyWorldOffset,
    doorIndicatorMesh: null,
    dispose: () => {
      ownedGeometries.forEach((g) => g.dispose());
      ownedMaterials.forEach((m) => m.dispose());
    },
  };
}

function buildWallWithTwoWindows(
  parent: THREE.Object3D,
  span: number,
  height: number,
  thick: number,
  baseY: number,
  offset: number,
  alongX: boolean,
  winW: number,
  winH: number,
  winBottom: number,
  wallMat: THREE.Material,
  trimMat: THREE.Material,
  glassMat: THREE.Material,
  addBox: (p: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, cs?: boolean) => THREE.Mesh,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
): void {
  const topH = Math.max(0.2, height - (winBottom + winH));
  const placeWallPiece = (len: number, h: number, posAlong: number, posY: number, m: THREE.Material): void => {
    if (alongX) {
      addBox(parent, len, h, thick, posAlong, baseY + posY, offset, m);
    } else {
      addBox(parent, thick, h, len, offset, baseY + posY, posAlong, m);
    }
  };

  // Sill band & header band spanning full facade width.
  placeWallPiece(span, winBottom, 0, winBottom * 0.5, wallMat);
  placeWallPiece(span, topH, 0, winBottom + winH + topH * 0.5, wallMat);

  // Compute piers leaving two symmetric windows open.
  const maxWinW = Math.min(winW, (span - 1.8) * 0.48);
  const gapCenter = Math.max(0.65, span * 0.16);
  const outerPier = Math.max(0.42, (span - gapCenter - maxWinW * 2) * 0.5);
  const winCenterOffset = gapCenter * 0.5 + maxWinW * 0.5;

  placeWallPiece(outerPier, winH, -(span * 0.5 - outerPier * 0.5), winBottom + winH * 0.5, wallMat);
  placeWallPiece(outerPier, winH, span * 0.5 - outerPier * 0.5, winBottom + winH * 0.5, wallMat);
  placeWallPiece(gapCenter, winH, 0, winBottom + winH * 0.5, wallMat);

  // Transparent glass panes + window sills.
  const glassGeo = trackGeo(new THREE.PlaneGeometry(maxWinW, winH));
  for (const side of [-1, 1]) {
    const cx = side * winCenterOffset;
    const pane = new THREE.Mesh(glassGeo, glassMat);
    if (alongX) {
      pane.position.set(cx, baseY + winBottom + winH * 0.5, offset + (offset >= 0 ? 0.02 : -0.02));
      addBox(parent, maxWinW + 0.14, 0.1, thick + 0.14, cx, baseY + winBottom, offset, trimMat, false);
    } else {
      pane.rotation.y = Math.PI * 0.5;
      pane.position.set(offset + (offset >= 0 ? 0.02 : -0.02), baseY + winBottom + winH * 0.5, cx);
      addBox(parent, thick + 0.14, 0.1, maxWinW + 0.14, offset, baseY + winBottom, cx, trimMat, false);
    }
    parent.add(pane);
  }
}

function buildFurnitureMesh(
  item: InteriorFurniture,
  materials: ProceduralMaterials,
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  trackMat: <T extends THREE.Material>(m: T) => T,
  animatedParts: BuiltBuildingVisual['animatedParts'],
  rng: SeededRng,
): THREE.Group {
  const g = new THREE.Group();
  g.name = `Furn_${item.id}`;
  g.position.set(item.lx, item.ly, item.lz);
  g.rotation.y = item.rotY;

  const baseMat = trackMat(new THREE.MeshStandardMaterial({ color: item.color, roughness: 0.72, metalness: 0.05 }));
  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({ color: item.accentColor ?? 0xeef1f3, roughness: 0.65, metalness: 0.06 }),
  );

  const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, parent: THREE.Object3D = g): THREE.Mesh => {
    const m = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  switch (item.kind) {
    case 'bed': {
      addBox(item.w, 0.22, item.d, 0, 0.24, 0, materials.woodFloorMat);
      addBox(item.w * 0.94, 0.26, item.d * 0.94, 0, 0.45, 0, accentMat);
      // Blanket half
      addBox(item.w * 0.96, 0.28, item.d * 0.56, 0, 0.46, item.d * 0.18, baseMat);
      // Pillows
      addBox(item.w * 0.36, 0.12, 0.36, -item.w * 0.22, 0.62, -item.d * 0.3, accentMat);
      addBox(item.w * 0.36, 0.12, 0.36, item.w * 0.22, 0.62, -item.d * 0.3, accentMat);
      // Headboard
      addBox(item.w, 0.68, 0.1, 0, 0.52, -item.d * 0.48, materials.woodFloorMat);
      break;
    }
    case 'sofa': {
      addBox(item.w, 0.34, item.d, 0, 0.22, 0, baseMat);
      addBox(item.w, 0.48, 0.18, 0, 0.52, -item.d * 0.38, baseMat);
      addBox(0.16, 0.4, item.d, -item.w * 0.46, 0.42, 0, baseMat);
      addBox(0.16, 0.4, item.d, item.w * 0.46, 0.42, 0, baseMat);
      break;
    }
    case 'dining_table':
    case 'cafe_table': {
      addBox(item.w, 0.08, item.d, 0, item.h - 0.04, 0, baseMat);
      const legO = item.w * 0.4;
      const legZ = item.d * 0.38;
      for (const lx of [-legO, legO]) {
        for (const lz of [-legZ, legZ]) {
          addBox(0.08, item.h - 0.06, 0.08, lx, (item.h - 0.06) * 0.5, lz, materials.metalDarkMat);
        }
      }
      break;
    }
    case 'chair': {
      addBox(item.w, 0.06, item.d, 0, 0.42, 0, baseMat);
      addBox(item.w, 0.42, 0.06, 0, 0.66, -item.d * 0.42, baseMat);
      addBox(0.05, 0.42, 0.05, -0.18, 0.21, -0.18, baseMat);
      addBox(0.05, 0.42, 0.05, 0.18, 0.21, -0.18, baseMat);
      addBox(0.05, 0.42, 0.05, -0.18, 0.21, 0.18, baseMat);
      addBox(0.05, 0.42, 0.05, 0.18, 0.21, 0.18, baseMat);
      break;
    }
    case 'kitchen_counter':
    case 'reception_desk': {
      addBox(item.w, item.h - 0.08, item.d, 0, (item.h - 0.08) * 0.5, 0, baseMat);
      addBox(item.w + 0.06, 0.08, item.d + 0.06, 0, item.h - 0.04, 0, accentMat);
      break;
    }
    case 'fridge': {
      addBox(item.w, item.h, item.d, 0, item.h * 0.5, 0, baseMat);
      addBox(0.04, 0.36, 0.06, item.w * 0.35, item.h * 0.66, item.d * 0.52, materials.metalDarkMat);
      break;
    }
    case 'bath_unit': {
      addBox(item.w, item.h * 0.72, item.d, 0, item.h * 0.36, 0, baseMat);
      addBox(item.w * 0.84, 0.06, item.d * 0.72, 0, item.h * 0.72, 0, trackMat(new THREE.MeshStandardMaterial({ color: 0x8ecae6, roughness: 0.2 })));
      break;
    }
    case 'produce_stall': {
      addBox(item.w, 0.72, item.d, 0, 0.36, 0, baseMat);
      const stockGroup = new THREE.Group();
      stockGroup.name = 'StockCrates';
      g.add(stockGroup);
      const crateColors = [0xd9534f, 0x5cb85c, 0xf0ad4e, 0xe87b35];
      for (let i = 0; i < 4; i += 1) {
        const cm = trackMat(new THREE.MeshStandardMaterial({ color: crateColors[i % crateColors.length], roughness: 0.7 }));
        addBox(0.42, 0.26, 0.68, -0.72 + i * 0.48, 0.85, 0, cm, stockGroup);
      }
      g.userData.stockGroup = stockGroup;
      break;
    }
    case 'cashier_counter': {
      addBox(item.w, item.h, item.d, 0, item.h * 0.5, 0, baseMat);
      // Register screen with subtle emissive glow.
      addBox(0.42, 0.3, 0.08, -0.35, item.h + 0.16, 0, trackMat(new THREE.MeshStandardMaterial({ color: 0x16222c, emissive: item.accentColor ?? 0x34d399, emissiveIntensity: 0.9 })));
      break;
    }
    case 'office_desk':
    case 'police_desk': {
      addBox(item.w, 0.08, item.d, 0, item.h - 0.04, 0, baseMat);
      addBox(0.08, item.h - 0.04, item.d - 0.1, -item.w * 0.44, (item.h - 0.04) * 0.5, 0, materials.metalDarkMat);
      addBox(0.08, item.h - 0.04, item.d - 0.1, item.w * 0.44, (item.h - 0.04) * 0.5, 0, materials.metalDarkMat);
      // Monitor
      addBox(0.54, 0.34, 0.05, 0, item.h + 0.22, -0.1, trackMat(new THREE.MeshStandardMaterial({ color: 0x18222e, emissive: item.accentColor ?? 0x3b82f6, emissiveIntensity: 0.7 })));
      break;
    }
    case 'factory_machine': {
      addBox(item.w, item.h * 0.65, item.d, 0, item.h * 0.325, 0, baseMat);
      addBox(item.w * 0.55, item.h * 0.4, item.d * 0.55, 0, item.h * 0.85, 0, accentMat);
      const gear = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.38, 0.38, 0.16, 8)), materials.metalBrushedMat);
      gear.rotation.x = Math.PI * 0.5;
      gear.position.set(0, item.h * 0.68, item.d * 0.54);
      g.add(gear);
      animatedParts.push({ object: gear, mode: 'spin_y', phase: rng.range(0, 6) });
      break;
    }
    case 'pallet_rack': {
      const stockGroup = new THREE.Group();
      addBox(item.w, 0.08, item.d, 0, 0.9, 0, materials.metalDarkMat);
      addBox(item.w, 0.08, item.d, 0, 1.8, 0, materials.metalDarkMat);
      g.add(stockGroup);
      for (let i = -1; i <= 1; i += 1) {
        addBox(0.52, 0.45, 0.68, i * 0.58, 0.32, 0, baseMat, stockGroup);
        addBox(0.52, 0.45, 0.68, i * 0.58, 1.2, 0, accentMat, stockGroup);
      }
      g.userData.stockGroup = stockGroup;
      break;
    }
    case 'clinic_bed': {
      addBox(item.w, 0.22, item.d, 0, 0.5, 0, baseMat);
      addBox(item.w * 0.92, 0.14, item.d * 0.92, 0, 0.66, 0, accentMat);
      addBox(0.08, 0.46, 0.08, -item.w * 0.4, 0.23, -item.d * 0.4, materials.metalBrushedMat);
      addBox(0.08, 0.46, 0.08, item.w * 0.4, 0.23, -item.d * 0.4, materials.metalBrushedMat);
      addBox(0.08, 0.46, 0.08, -item.w * 0.4, 0.23, item.d * 0.4, materials.metalBrushedMat);
      addBox(0.08, 0.46, 0.08, item.w * 0.4, 0.23, item.d * 0.4, materials.metalBrushedMat);
      break;
    }
    case 'podium': {
      addBox(item.w, item.h, item.d, 0, item.h * 0.5, 0, baseMat);
      addBox(item.w * 0.36, 0.36, 0.06, 0, item.h * 0.55, item.d * 0.52, accentMat);
      break;
    }
    case 'park_bench': {
      addBox(item.w, 0.09, item.d, 0, 0.42, 0, baseMat);
      addBox(item.w, 0.34, 0.08, 0, 0.66, -item.d * 0.42, baseMat);
      addBox(0.09, 0.42, item.d * 0.85, -item.w * 0.42, 0.21, 0, materials.metalDarkMat);
      addBox(0.09, 0.42, item.d * 0.85, item.w * 0.42, 0.21, 0, materials.metalDarkMat);
      break;
    }
    case 'ceiling_lamp': {
      const lampMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xfff3d4,
          emissive: 0xffd280,
          emissiveIntensity: 0.45,
          roughness: 0.25,
        }),
      );
      const bulb = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.28, 0.34, 0.14, 10)), lampMat);
      g.add(bulb);
      g.userData.bulbMesh = bulb;
      g.userData.bulbMaterial = lampMat;
      break;
    }
    case 'staircase': {
      const steps = 8;
      for (let i = 0; i < steps; i += 1) {
        const sy = (i + 0.5) * (item.h / steps);
        const sz = item.d * 0.5 - (i + 0.5) * (item.d / steps);
        addBox(item.w, 0.12, item.d / steps + 0.04, 0, sy, sz, baseMat);
      }
      break;
    }
    case 'plant_pot': {
      const pot = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.22, 0.16, 0.36, 8)), trackMat(new THREE.MeshStandardMaterial({ color: 0xa66b4c, roughness: 0.85 })));
      pot.position.y = 0.18;
      g.add(pot);
      const leafMat = trackMat(createFoliageWindMaterial({ color: item.color, swayScale: 0.32, heightMask: 0.2 }));
      const leaves = new THREE.Mesh(trackGeo(new THREE.IcosahedronGeometry(0.32, 0)), leafMat);
      leaves.position.y = 0.62;
      g.add(leaves);
      break;
    }
    case 'rug': {
      const rug = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(item.w, item.h, item.d)), baseMat);
      rug.receiveShadow = true;
      g.add(rug);
      break;
    }
    case 'door': {
      const leaf = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(item.w, item.h, item.d)), baseMat);
      leaf.position.set(0, item.h * 0.5, 0);
      g.add(leaf);
      break;
    }
    case 'fire_bay': {
      const pad = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(item.w, item.h, item.d)), baseMat);
      pad.receiveShadow = true;
      g.add(pad);
      break;
    }
    case 'solar_inverter':
    case 'pump_console': {
      addBox(item.w, item.h, item.d, 0, item.h * 0.5, 0, baseMat);
      addBox(item.w * 0.6, 0.28, 0.06, 0, item.h * 0.65, item.d * 0.52, trackMat(new THREE.MeshStandardMaterial({ color: 0x0b1622, emissive: item.accentColor ?? 0x38bdf8, emissiveIntensity: 1.0 })));
      break;
    }
    default: {
      addBox(item.w, item.h, item.d, 0, item.h * 0.5, 0, baseMat);
      break;
    }
  }

  return g;
}

function buildParkVisual(
  blueprint: BuildingInteriorBlueprint,
  exteriorGroup: THREE.Group,
  interiorGroup: THREE.Group,
  floorGroups: THREE.Group[],
  animatedParts: BuiltBuildingVisual['animatedParts'],
  trackGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  trackMat: <T extends THREE.Material>(m: T) => T,
): void {
  const fg = new THREE.Group();
  floorGroups.push(fg);
  interiorGroup.add(fg);

  const pathMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc2b8a3, roughness: 0.9 }));
  const pathX = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.6, 0.04, 1.4)), pathMat);
  pathX.position.y = 0.16;
  pathX.receiveShadow = true;
  exteriorGroup.add(pathX);
  const pathZ = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.4, 0.04, 8.6)), pathMat);
  pathZ.position.y = 0.16;
  pathZ.receiveShadow = true;
  exteriorGroup.add(pathZ);

  // Central stone fountain with shimmering water disc.
  const basin = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(1.35, 1.45, 0.48, 12)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xb6bec6, roughness: 0.82 })),
  );
  basin.position.y = 0.36;
  basin.castShadow = true;
  basin.receiveShadow = true;
  exteriorGroup.add(basin);

  const water = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(1.12, 1.12, 0.1, 12)),
    trackMat(new THREE.MeshPhysicalMaterial({ color: 0x38a3c7, roughness: 0.12, metalness: 0.1, clearcoat: 1.0 })),
  );
  water.position.y = 0.54;
  exteriorGroup.add(water);
  const jet = new THREE.Mesh(
    trackGeo(new THREE.ConeGeometry(0.18, 0.72, 8)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xdff6ff, transparent: true, opacity: 0.72, roughness: 0.1 })),
  );
  jet.position.y = 0.92;
  exteriorGroup.add(jet);
  animatedParts.push({ object: jet, mode: 'bob', phase: 0 });

  // Four corner low-poly wind-swaying trees.
  const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x6b4c35, roughness: 0.92 }));
  const canopyMat = trackMat(createFoliageWindMaterial({ color: 0x3f824e, swayScale: 0.75, heightMask: 0.1 }));
  for (const [tx, tz] of [[-2.9, -2.9], [2.9, -2.9], [-2.9, 2.9], [2.9, 2.9]]) {
    const t = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.14, 0.22, 1.65, 6)), trunkMat);
    t.position.set(tx ?? 0, 0.95, tz ?? 0);
    t.castShadow = true;
    exteriorGroup.add(t);
    const c = new THREE.Mesh(trackGeo(new THREE.IcosahedronGeometry(1.15, 0)), canopyMat);
    c.position.set(tx ?? 0, 2.35, tz ?? 0);
    c.castShadow = true;
    exteriorGroup.add(c);
  }

  // Park benches from blueprint.
  const benchMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x7b5538, roughness: 0.8 }));
  const floor0 = blueprint.floors[0];
  if (floor0) {
    for (const item of floor0.furniture) {
      if (item.kind === 'park_bench') {
        const b = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(item.w, 0.42, item.d)), benchMat);
        b.position.set(item.lx, item.ly + 0.3, item.lz);
        b.rotation.y = item.rotY;
        b.castShadow = true;
        exteriorGroup.add(b);
      }
    }
  }
}

/**
 * Applies live cutaway slice state, interior vs parallax LOD, occupancy lighting,
 * and animated mechanical parts to a built building visual.
 */
export function updateBuildingVisual(
  visual: BuiltBuildingVisual,
  cutState: CutawayComputedState | undefined,
  distanceToCamera: number,
  realInteriorRadius: number,
  parallaxRadius: number,
  nightFactor: number,
  occupancyRatio: number,
  stockRatio: number,
  elapsedTime: number,
): void {
  const isOpened = cutState?.active ?? false;
  const fade = cutState?.fade ?? 0;
  const cutHeight = cutState?.cutHeight ?? 120;

  for (const u of visual.cutawayUniforms) {
    u.uCutEnabled.value = isOpened ? Math.min(1, fade * 1.15) : 0;
    u.uCutFade.value = fade;
    u.uCutHeight.value = cutHeight;
  }

  // Completely hide roof mesh when fade completes to guarantee clean top-down interior clarity.
  visual.roofGroup.visible = fade < 0.92;

  // Toggle floor visibility cleanly according to active cutaway floor slice.
  const maxFloor = cutState?.visibleMaxFloor ?? visual.floorGroups.length - 1;
  const showRealInterior = isOpened || distanceToCamera <= realInteriorRadius;
  visual.interiorGroup.visible = showRealInterior;
  if (showRealInterior) {
    for (let i = 0; i < visual.floorGroups.length; i += 1) {
      const fg = visual.floorGroups[i];
      if (fg) {
        fg.visible = i <= maxFloor;
      }
    }
  }

  // Switch distant window planes to InteriorParallaxShader when outside real interior radius.
  const showParallax = !showRealInterior && distanceToCamera <= parallaxRadius;
  for (const pm of visual.parallaxMeshes) {
    pm.visible = showParallax;
  }
  for (const pMat of visual.parallaxMaterials) {
    const u = pMat.uniforms;
    if (u.uNightFactor) u.uNightFactor.value = nightFactor;
    if (u.uOccupancy) u.uOccupancy.value = occupancyRatio;
  }

  // Warm interior ceiling lamps dynamically brighten at night & when occupied.
  const lampIntensity = 0.25 + nightFactor * 1.55 * (0.3 + occupancyRatio * 0.7) + (isOpened ? 0.55 : 0);
  for (const lm of visual.interiorLightMaterials) {
    lm.emissiveIntensity = lampIntensity;
  }

  if (visual.signMaterial) {
    visual.signMaterial.emissiveIntensity = 0.45 + nightFactor * 1.45;
  }

  // Market & factory stock crates visually scale with real inventory ratio.
  const stockVis = Math.max(0.12, Math.min(1, stockRatio));
  for (const sg of visual.stockDependentGroups) {
    sg.scale.y = stockVis;
    sg.visible = stockRatio > 0.02;
  }

  // Subtle machinery / fountain animations.
  for (const part of visual.animatedParts) {
    if (part.mode === 'spin_y') {
      part.object.rotation.z = elapsedTime * 1.8 + part.phase;
    } else if (part.mode === 'bob') {
      part.object.scale.y = 0.85 + 0.22 * Math.sin(elapsedTime * 5.2 + part.phase);
    }
  }
}
