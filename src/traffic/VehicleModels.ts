import * as THREE from 'three';

export type VehicleKind = 'sedan' | 'suv' | 'bus' | 'truck' | 'police' | 'ambulance' | 'fire_truck';

export interface BuiltVehicleMesh {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  wheelRotors: THREE.Object3D[]; // spin X
  frontSteerPivots: THREE.Object3D[]; // rotate Y
  headlightMat: THREE.MeshStandardMaterial;
  brakeLightMat: THREE.MeshStandardMaterial;
  sirenLeftMat: THREE.MeshStandardMaterial | null;
  sirenRightMat: THREE.MeshStandardMaterial | null;
  halfWidth: number;
  halfLength: number;
  wheelRadius: number;
  dispose: () => void;
}

const SEDAN_COLORS = [0x3b6e8c, 0xc84b31, 0x3b7a57, 0xd9a74a, 0x626c78, 0xe8eaed, 0x2c3e50];

export function buildVehicleModel(kind: VehicleKind, colorIndex = 0): BuiltVehicleMesh {
  const root = new THREE.Group();
  root.name = `Vehicle_${kind}`;
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };

  let halfW = 0.92;
  let halfL = 2.15;
  let bodyH = 0.62;
  let cabinH = 0.66;
  let wheelR = 0.34;
  let paintColor = SEDAN_COLORS[colorIndex % SEDAN_COLORS.length] ?? 0x3b6e8c;

  if (kind === 'suv') {
    halfW = 0.98;
    halfL = 2.25;
    bodyH = 0.72;
    cabinH = 0.78;
    wheelR = 0.38;
  } else if (kind === 'bus') {
    halfW = 1.16;
    halfL = 4.15;
    bodyH = 1.15;
    cabinH = 1.05;
    wheelR = 0.44;
    paintColor = 0x2c7a7b;
  } else if (kind === 'truck') {
    halfW = 1.12;
    halfL = 3.5;
    bodyH = 0.78;
    cabinH = 1.55;
    wheelR = 0.42;
    paintColor = 0xd97706;
  } else if (kind === 'police') {
    paintColor = 0x1e293b;
  } else if (kind === 'ambulance') {
    halfW = 1.06;
    halfL = 2.65;
    bodyH = 0.78;
    cabinH = 1.18;
    wheelR = 0.38;
    paintColor = 0xf4f6f8;
  } else if (kind === 'fire_truck') {
    halfW = 1.16;
    halfL = 3.65;
    bodyH = 1.05;
    cabinH = 1.08;
    wheelR = 0.44;
    paintColor = 0xc82d2d;
  }

  const paintMat = trackMat(new THREE.MeshStandardMaterial({ color: paintColor, roughness: 0.34, metalness: 0.36 }));
  const whiteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.42, metalness: 0.16 }));
  const darkMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1f252c, roughness: 0.65, metalness: 0.35 }));
  const tireMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1c2026, roughness: 0.92, metalness: 0.05 }));
  const rimMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xbac4cf, roughness: 0.32, metalness: 0.8 }));
  const glassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x9cc7e4,
      roughness: 0.08,
      metalness: 0.1,
      transparent: true,
      opacity: 0.44,
      clearcoat: 1.0,
      depthWrite: false,
    }),
  );
  const headlightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfff6dc,
      emissive: 0xffe9b5,
      emissiveIntensity: 0.35,
      roughness: 0.2,
    }),
  );
  const brakeLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x8f1e1e,
      emissive: 0xff2b2b,
      emissiveIntensity: 0.2,
      roughness: 0.25,
    }),
  );

  // Main chassis lower hull.
  const hull = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 2, bodyH, halfL * 2)), paintMat);
  hull.position.y = bodyH * 0.5;
  hull.castShadow = true;
  hull.receiveShadow = true;
  bodyGroup.add(hull);

  // Front & rear bumpers.
  const bumperGeo = trackGeo(new THREE.BoxGeometry(halfW * 2.04, 0.2, 0.18));
  const fBump = new THREE.Mesh(bumperGeo, darkMat);
  fBump.position.set(0, 0.16, halfL + 0.02);
  bodyGroup.add(fBump);
  const rBump = new THREE.Mesh(bumperGeo, darkMat);
  rBump.position.set(0, 0.16, -halfL - 0.02);
  bodyGroup.add(rBump);

  // Upper cabin / cargo superstructure with visible interior seats & steering wheel.
  if (kind === 'truck') {
    const cab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.9, cabinH * 0.72, 1.85)), paintMat);
    cab.position.set(0, bodyH + cabinH * 0.36, halfL - 1.02);
    cab.castShadow = true;
    bodyGroup.add(cab);
    const cargo = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.96, cabinH + 0.15, halfL * 1.38)), whiteMat);
    cargo.position.set(0, bodyH + (cabinH + 0.15) * 0.5, -0.92);
    cargo.castShadow = true;
    cargo.receiveShadow = true;
    bodyGroup.add(cargo);
    const stripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.98, 0.22, halfL * 1.32)), paintMat);
    stripe.position.set(0, bodyH + 0.6, -0.92);
    bodyGroup.add(stripe);
    const windshield = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.72, 0.58, 0.08)), glassMat);
    windshield.position.set(0, bodyH + 0.72, halfL - 0.08);
    bodyGroup.add(windshield);
  } else if (kind === 'bus') {
    const roof = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.96, 0.2, halfL * 1.96)), whiteMat);
    roof.position.set(0, bodyH + cabinH, 0);
    roof.castShadow = true;
    bodyGroup.add(roof);
    const glassWrap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.94, cabinH - 0.12, halfL * 1.92)), glassMat);
    glassWrap.position.set(0, bodyH + cabinH * 0.48, 0);
    bodyGroup.add(glassWrap);
    // Interior passenger seat rows visible through glass.
    for (let rz = -2.8; rz <= 2.4; rz += 1.3) {
      const seatL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.65, 0.55, 0.45)), darkMat);
      seatL.position.set(-0.62, bodyH + 0.25, rz);
      bodyGroup.add(seatL);
      const seatR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.65, 0.55, 0.45)), darkMat);
      seatR.position.set(0.62, bodyH + 0.25, rz);
      bodyGroup.add(seatR);
    }
    const destBar = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.15, 0.2, 0.08)),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x101820, emissive: 0x34d399, emissiveIntensity: 1.35 })),
    );
    destBar.position.set(0, bodyH + cabinH - 0.18, halfL + 0.02);
    bodyGroup.add(destBar);
  } else if (kind === 'ambulance') {
    const box = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.94, cabinH, halfL * 1.32)), whiteMat);
    box.position.set(0, bodyH + cabinH * 0.5, -0.78);
    box.castShadow = true;
    bodyGroup.add(box);
    const stripe = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.98, 0.22, halfL * 1.3)), trackMat(new THREE.MeshStandardMaterial({ color: 0xd93838, roughness: 0.4 })));
    stripe.position.set(0, bodyH + 0.35, -0.78);
    bodyGroup.add(stripe);
    const cab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.78, cabinH * 0.65, 1.45)), glassMat);
    cab.position.set(0, bodyH + cabinH * 0.34, halfL - 0.92);
    bodyGroup.add(cab);
  } else if (kind === 'fire_truck') {
    const cab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.92, cabinH, 2.2)), paintMat);
    cab.position.set(0, bodyH + cabinH * 0.5, halfL - 1.15);
    cab.castShadow = true;
    bodyGroup.add(cab);
    const ladder = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.82, 0.18, 4.6)), rimMat);
    ladder.position.set(0, bodyH + cabinH * 0.42, -0.75);
    ladder.rotation.x = 0.04;
    bodyGroup.add(ladder);
    const ws = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.74, 0.56, 0.08)), glassMat);
    ws.position.set(0, bodyH + cabinH * 0.62, halfL - 0.04);
    bodyGroup.add(ws);
  } else {
    // Sedan / SUV / Police with real interior seats visible through tinted glass.
    const cabL = kind === 'suv' ? halfL * 1.36 : halfL * 1.02;
    const cabZ = kind === 'suv' ? -0.35 : -0.18;
    const roof = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.62, 0.12, cabL * 0.86)), kind === 'police' ? whiteMat : paintMat);
    roof.position.set(0, bodyH + cabinH, cabZ);
    roof.castShadow = true;
    bodyGroup.add(roof);

    const glass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(halfW * 1.66, cabinH - 0.08, cabL)), glassMat);
    glass.position.set(0, bodyH + cabinH * 0.48, cabZ);
    bodyGroup.add(glass);

    // Interior dashboard & seats.
    const seatGeo = trackGeo(new THREE.BoxGeometry(0.46, 0.42, 0.4));
    for (const sx of [-0.36, 0.36]) {
      const fSeat = new THREE.Mesh(seatGeo, darkMat);
      fSeat.position.set(sx, bodyH + 0.16, cabZ + 0.25);
      bodyGroup.add(fSeat);
    }
    const steering = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.11, 0.02, 6, 10)), darkMat);
    steering.position.set(-0.36, bodyH + 0.32, cabZ + 0.65);
    steering.rotation.x = 0.65;
    bodyGroup.add(steering);
  }

  // Headlights (+Z front) & brake lights (-Z rear).
  const lightGeo = trackGeo(new THREE.BoxGeometry(0.34, 0.16, 0.08));
  for (const sx of [-halfW * 0.65, halfW * 0.65]) {
    const hl = new THREE.Mesh(lightGeo, headlightMat);
    hl.position.set(sx, bodyH * 0.6, halfL + 0.02);
    bodyGroup.add(hl);
    const bl = new THREE.Mesh(lightGeo, brakeLightMat);
    bl.position.set(sx, bodyH * 0.62, -halfL - 0.02);
    bodyGroup.add(bl);
  }

  // Emergency roof lightbar for police / ambulance / fire truck.
  let sirenLeftMat: THREE.MeshStandardMaterial | null = null;
  let sirenRightMat: THREE.MeshStandardMaterial | null = null;
  if (kind === 'police' || kind === 'ambulance' || kind === 'fire_truck') {
    sirenLeftMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xff2222, emissiveIntensity: 1.6 }),
    );
    sirenRightMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3b82f6, emissive: 0x2277ff, emissiveIntensity: 1.6 }),
    );
    const barZ = kind === 'fire_truck' ? halfL - 1.1 : kind === 'ambulance' ? halfL - 0.85 : -0.1;
    const barY = bodyH + cabinH + 0.12;
    const lPod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.45, 0.14, 0.24)), sirenLeftMat);
    lPod.position.set(-0.26, barY, barZ);
    bodyGroup.add(lPod);
    const rPod = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.45, 0.14, 0.24)), sirenRightMat);
    rPod.position.set(0.26, barY, barZ);
    bodyGroup.add(rPod);
  }

  // 4 articulated wheels (front pair mounted inside steering pivots).
  const wheelRotors: THREE.Object3D[] = [];
  const frontSteerPivots: THREE.Object3D[] = [];
  const tireGeo = trackGeo(new THREE.CylinderGeometry(wheelR, wheelR, 0.28, 10));
  tireGeo.rotateZ(Math.PI * 0.5);
  const rimGeo = trackGeo(new THREE.CylinderGeometry(wheelR * 0.55, wheelR * 0.55, 0.3, 6));
  rimGeo.rotateZ(Math.PI * 0.5);

  const wx = halfW * 0.94;
  const wz = halfL * 0.66;
  const wheelCoords: Array<{ x: number; z: number; isFront: boolean }> = [
    { x: -wx, z: wz, isFront: true },
    { x: wx, z: wz, isFront: true },
    { x: -wx, z: -wz, isFront: false },
    { x: wx, z: -wz, isFront: false },
  ];

  for (const wc of wheelCoords) {
    const pivot = new THREE.Group();
    pivot.position.set(wc.x, wheelR, wc.z);
    const rotor = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rotor.add(tire);
    rotor.add(rim);
    pivot.add(rotor);
    root.add(pivot);

    wheelRotors.push(rotor);
    if (wc.isFront) {
      frontSteerPivots.push(pivot);
    }
  }

  return {
    root,
    bodyGroup,
    wheelRotors,
    frontSteerPivots,
    headlightMat,
    brakeLightMat,
    sirenLeftMat,
    sirenRightMat,
    halfWidth: halfW,
    halfLength: halfL,
    wheelRadius: wheelR,
    dispose: () => {
      ownedGeos.forEach((g) => g.dispose());
      ownedMats.forEach((m) => m.dispose());
    },
  };
}
