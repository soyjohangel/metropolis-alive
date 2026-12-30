import * as THREE from 'three';
import { IkPosture } from '../city/InteriorLayoutBuilder';
import { SpringDamper1D, SpringDamperAngle } from './SpringDamper';
import { solveTwoBoneIk, Vec3Like } from './TwoBoneIkSolver';

export type OutfitRole =
  | 'civilian'
  | 'clerk'
  | 'factory'
  | 'office'
  | 'doctor'
  | 'police'
  | 'firefighter'
  | 'official';

export interface HybridRigPoseInput {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  movedDist: number;
  posture: IkPosture;
  carryingBag: boolean;
  protesting: boolean;
  leftFootGroundY: number;
  rightFootGroundY: number;
  lookAtTarget?: Vec3Like | null;
  dt: number;
  elapsedTime: number;
}

const THIGH_LEN = 0.42;
const SHIN_LEN = 0.42;
const UPPER_ARM_LEN = 0.28;
const FOREARM_LEN = 0.26;

const SKIN_TONES = [0xf2c9a8, 0xdca57c, 0xb87b56, 0x8d5a3b, 0xebd0b7];
const HAIR_TONES = [0x2c221b, 0x4f3524, 0x8a643d, 0x1a1a1f, 0x6b6764];

/**
 * Articulated 15-node low-poly humanoid skeleton driven by closed-form
 * Two-Bone Analytical IK (legs & arms), ground-locked feet (zero foot sliding),
 * Look-At head IK, critically damped spring-dampers, and profession outfits.
 */
export class HybridCitizenRig {
  public readonly root = new THREE.Group();
  public readonly citizenId: string;

  // 15 semantic bone nodes
  public readonly pelvis = new THREE.Group();
  public readonly spine = new THREE.Group();
  public readonly chest = new THREE.Group();
  public readonly neck = new THREE.Group();
  public readonly head = new THREE.Group();
  public readonly leftShoulder = new THREE.Group();
  public readonly leftElbow = new THREE.Group();
  public readonly leftHand = new THREE.Group();
  public readonly rightShoulder = new THREE.Group();
  public readonly rightElbow = new THREE.Group();
  public readonly rightHand = new THREE.Group();
  public readonly leftHip = new THREE.Group();
  public readonly leftKnee = new THREE.Group();
  public readonly leftFoot = new THREE.Group();
  public readonly rightHip = new THREE.Group();
  public readonly rightKnee = new THREE.Group();
  public readonly rightFoot = new THREE.Group();

  // Visual limb segments aligned via lookAt/quaternion between IK joints
  private readonly lThighMesh: THREE.Mesh;
  private readonly lShinMesh: THREE.Mesh;
  private readonly rThighMesh: THREE.Mesh;
  private readonly rShinMesh: THREE.Mesh;
  private readonly lUpperArmMesh: THREE.Mesh;
  private readonly lForearmMesh: THREE.Mesh;
  private readonly rUpperArmMesh: THREE.Mesh;
  private readonly rForearmMesh: THREE.Mesh;

  // Held accessories
  private readonly shoppingBag: THREE.Group;
  private readonly protestSign: THREE.Group;

  // Animation state
  private stridePhase = 0;
  private readonly pelvisYSpring = new SpringDamper1D(0.84);
  private readonly torsoPitchSpring = new SpringDamperAngle(0);
  private readonly headYawSpring = new SpringDamperAngle(0);
  private readonly bodyTiltSpring = new SpringDamperAngle(0);

  private readonly ownedGeos: THREE.BufferGeometry[] = [];
  private readonly ownedMats: THREE.Material[] = [];

  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);

  public constructor(citizenId: string, role: OutfitRole, colorSeed: number) {
    this.citizenId = citizenId;
    this.root.name = `Citizen_${citizenId}`;
    this.root.userData.citizenId = citizenId;

    const palette = resolveOutfitColors(role, colorSeed);
    const skinMat = this.trackMat(new THREE.MeshStandardMaterial({ color: SKIN_TONES[colorSeed % SKIN_TONES.length] ?? 0xe8c09b, roughness: 0.72 }));
    const hairMat = this.trackMat(new THREE.MeshStandardMaterial({ color: HAIR_TONES[(colorSeed * 3) % HAIR_TONES.length] ?? 0x2c221b, roughness: 0.85 }));
    const topMat = this.trackMat(new THREE.MeshStandardMaterial({ color: palette.top, roughness: 0.76 }));
    const pantsMat = this.trackMat(new THREE.MeshStandardMaterial({ color: palette.pants, roughness: 0.84 }));
    const shoeMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.88 }));
    const accentMat = this.trackMat(new THREE.MeshStandardMaterial({ color: palette.accent, roughness: 0.55 }));

    // Register hierarchy for the 15-node skeleton.
    this.root.add(this.pelvis);
    this.pelvis.add(this.spine);
    this.spine.add(this.chest);
    this.chest.add(this.neck);
    this.neck.add(this.head);

    // Limb joint placeholders attached directly to root in local rig coordinates for clean analytical IK.
    this.root.add(
      this.leftHip,
      this.leftKnee,
      this.leftFoot,
      this.rightHip,
      this.rightKnee,
      this.rightFoot,
      this.leftShoulder,
      this.leftElbow,
      this.leftHand,
      this.rightShoulder,
      this.rightElbow,
      this.rightHand,
    );

    // Torso geometry
    this.pelvis.position.set(0, 0.84, 0);
    const hipMesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.32, 0.16, 0.2)), pantsMat);
    hipMesh.castShadow = true;
    this.pelvis.add(hipMesh);

    this.spine.position.set(0, 0.12, 0);
    const abdomen = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.3, 0.22, 0.19)), topMat);
    abdomen.position.y = 0.08;
    abdomen.castShadow = true;
    this.spine.add(abdomen);

    this.chest.position.set(0, 0.22, 0);
    const chestMesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.36, 0.26, 0.22)), topMat);
    chestMesh.position.y = 0.1;
    chestMesh.castShadow = true;
    this.chest.add(chestMesh);

    // Tie/vest stripe accent for profession readability.
    if (role !== 'civilian') {
      const badge = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.14, 0.22, 0.23)), accentMat);
      badge.position.set(0, 0.1, 0);
      this.chest.add(badge);
    }

    this.neck.position.set(0, 0.25, 0);
    const neckMesh = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 6)), skinMat);
    neckMesh.position.y = 0.03;
    this.neck.add(neckMesh);

    this.head.position.set(0, 0.09, 0);
    const headMesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.24, 0.25, 0.23)), skinMat);
    headMesh.position.y = 0.12;
    headMesh.castShadow = true;
    this.head.add(headMesh);

    const hair = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.26, 0.11, 0.25)), hairMat);
    hair.position.y = 0.22;
    this.head.add(hair);

    // Hardhat / police cap / firefighter helmet silhouette.
    if (role === 'factory' || role === 'police' || role === 'firefighter') {
      const hatCol = role === 'factory' ? 0xf59e0b : role === 'police' ? 0x1e3a5f : 0xdc2626;
      const hat = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.15, 0.17, 0.11, 8)),
        this.trackMat(new THREE.MeshStandardMaterial({ color: hatCol, roughness: 0.4 })),
      );
      hat.position.y = 0.28;
      this.head.add(hat);
    }

    // Limb capsule segments scaled dynamically to bone length.
    const legGeo = this.trackGeo(new THREE.CylinderGeometry(0.068, 0.056, 1.0, 6));
    const armGeo = this.trackGeo(new THREE.CylinderGeometry(0.048, 0.04, 1.0, 6));
    const shoeGeo = this.trackGeo(new THREE.BoxGeometry(0.11, 0.08, 0.22));
    const handGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.08, 0.08));

    this.lThighMesh = this.makeSegment(legGeo, pantsMat);
    this.lShinMesh = this.makeSegment(legGeo, pantsMat);
    this.rThighMesh = this.makeSegment(legGeo, pantsMat);
    this.rShinMesh = this.makeSegment(legGeo, pantsMat);

    this.lUpperArmMesh = this.makeSegment(armGeo, topMat);
    this.lForearmMesh = this.makeSegment(armGeo, skinMat);
    this.rUpperArmMesh = this.makeSegment(armGeo, topMat);
    this.rForearmMesh = this.makeSegment(armGeo, skinMat);

    const lShoe = new THREE.Mesh(shoeGeo, shoeMat);
    lShoe.position.set(0, 0.04, 0.05);
    this.leftFoot.add(lShoe);
    const rShoe = new THREE.Mesh(shoeGeo, shoeMat);
    rShoe.position.set(0, 0.04, 0.05);
    this.rightFoot.add(rShoe);

    this.leftHand.add(new THREE.Mesh(handGeo, skinMat));
    this.rightHand.add(new THREE.Mesh(handGeo, skinMat));

    // Grocery shopping bag attached to right hand when returning from market.
    this.shoppingBag = new THREE.Group();
    const bagBody = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.24, 0.28, 0.14)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0xd9a773, roughness: 0.85 })),
    );
    bagBody.position.y = -0.18;
    const bagProduce = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.16, 0.09, 0.09)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0x52b862, roughness: 0.7 })),
    );
    bagProduce.position.y = -0.02;
    this.shoppingBag.add(bagBody, bagProduce);
    this.shoppingBag.visible = false;
    this.rightHand.add(this.shoppingBag);

    // Protest placard raised outside City Hall during unrest.
    this.protestSign = new THREE.Group();
    const stick = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.02, 0.02, 0.85, 6)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0x8a6948, roughness: 0.85 })),
    );
    stick.position.y = 0.35;
    const board = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.56, 0.34, 0.04)),
      this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0x7c2d12, emissiveIntensity: 0.2, roughness: 0.6 })),
    );
    board.position.y = 0.72;
    this.protestSign.add(stick, board);
    this.protestSign.visible = false;
    this.rightHand.add(this.protestSign);

    this.root.traverse((obj) => {
      obj.userData.citizenId = citizenId;
    });
  }

  private makeSegment(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    this.root.add(m);
    return m;
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMats.push(m);
    return m;
  }

  public updatePose(pose: HybridRigPoseInput): void {
    const dt = Math.max(0.001, Math.min(0.08, pose.dt));
    this.root.position.set(pose.x, pose.y, pose.z);
    this.root.rotation.y = pose.yaw;

    this.shoppingBag.visible = pose.carryingBag && !pose.protesting;
    this.protestSign.visible = pose.protesting;

    // Bind stride phase strictly to linear distance walked (eliminates foot sliding).
    if (pose.speed > 0.06 && pose.movedDist > 0) {
      this.stridePhase = (this.stridePhase + pose.movedDist * 3.15) % (Math.PI * 2);
    }

    const walkBlend = Math.max(0, Math.min(1, pose.speed / 1.4));
    const isSleeping = pose.posture === 'sleep' || pose.posture === 'medical_rest';
    const isSitting = pose.posture === 'sit' || pose.posture === 'eat';
    const isWorking = pose.posture === 'stand_work' || pose.posture === 'shop';

    // Convert world foot raycast heights to local space relative to root.y.
    const lGroundLocal = Math.max(-0.5, Math.min(0.5, pose.leftFootGroundY - pose.y));
    const rGroundLocal = Math.max(-0.5, Math.min(0.5, pose.rightFootGroundY - pose.y));
    const minGroundLocal = Math.min(lGroundLocal, rGroundLocal);

    // Desired pelvis height & torso posture per IK activity.
    let targetPelvisY = 0.84 + minGroundLocal;
    let targetBodyTiltX = 0;
    let targetTorsoPitch = 0;

    if (isSleeping) {
      targetPelvisY = 0.62;
      targetBodyTiltX = -Math.PI * 0.48; // recline on bed mattress
    } else if (isSitting) {
      targetPelvisY = 0.50;
      targetTorsoPitch = pose.posture === 'eat' ? 0.16 : 0.05;
    } else if (walkBlend > 0.05) {
      const bob = Math.abs(Math.sin(this.stridePhase)) * 0.045 * walkBlend;
      targetPelvisY += bob - 0.02 * walkBlend;
      targetTorsoPitch = 0.08 * walkBlend;
    } else if (isWorking) {
      targetTorsoPitch = 0.09;
    }

    const pelvisY = this.pelvisYSpring.step(targetPelvisY, 14, dt);
    const torsoPitch = this.torsoPitchSpring.step(targetTorsoPitch, 10, dt);
    const bodyTilt = this.bodyTiltSpring.step(targetBodyTiltX, 9, dt);

    this.pelvis.position.set(0, pelvisY, 0);
    this.pelvis.rotation.set(bodyTilt, 0, 0);
    this.spine.rotation.set(torsoPitch, 0, 0);

    // Compute hip and shoulder origins in rig-local space.
    const lHipPos: Vec3Like = { x: -0.11, y: pelvisY - 0.04, z: 0 };
    const rHipPos: Vec3Like = { x: 0.11, y: pelvisY - 0.04, z: 0 };

    const sinTilt = Math.sin(bodyTilt);
    const cosTilt = Math.cos(bodyTilt);
    const shoulderOffsetY = 0.55;
    const lShPos: Vec3Like = {
      x: -0.23,
      y: pelvisY + shoulderOffsetY * cosTilt,
      z: shoulderOffsetY * sinTilt,
    };
    const rShPos: Vec3Like = {
      x: 0.23,
      y: pelvisY + shoulderOffsetY * cosTilt,
      z: shoulderOffsetY * sinTilt,
    };

    // Foot IK targets (local rig space).
    let lFootTarget: Vec3Like;
    let rFootTarget: Vec3Like;
    let lKneePole: Vec3Like = { x: -0.11, y: pelvisY * 0.55, z: 0.75 };
    let rKneePole: Vec3Like = { x: 0.11, y: pelvisY * 0.55, z: 0.75 };

    if (isSleeping) {
      lFootTarget = { x: -0.11, y: 0.62, z: -0.82 };
      rFootTarget = { x: 0.11, y: 0.62, z: -0.82 };
      lKneePole = { x: -0.11, y: 0.9, z: -0.4 };
      rKneePole = { x: 0.11, y: 0.9, z: -0.4 };
    } else if (isSitting) {
      lFootTarget = { x: -0.12, y: 0.02, z: 0.38 };
      rFootTarget = { x: 0.12, y: 0.02, z: 0.38 };
      lKneePole = { x: -0.14, y: 0.52, z: 0.55 };
      rKneePole = { x: 0.14, y: 0.52, z: 0.55 };
    } else {
      const strideLen = 0.32 * walkBlend;
      const liftAmp = 0.12 * walkBlend;
      const sL = Math.sin(this.stridePhase);
      const sR = Math.sin(this.stridePhase + Math.PI);
      lFootTarget = {
        x: -0.11,
        y: lGroundLocal + Math.max(0, Math.cos(this.stridePhase)) * liftAmp,
        z: sL * strideLen,
      };
      rFootTarget = {
        x: 0.11,
        y: rGroundLocal + Math.max(0, Math.cos(this.stridePhase + Math.PI)) * liftAmp,
        z: sR * strideLen,
      };
    }

    // Solve both legs with Two-Bone Analytical IK.
    const ikL = solveTwoBoneIk(lHipPos, lFootTarget, lKneePole, THIGH_LEN, SHIN_LEN);
    const ikR = solveTwoBoneIk(rHipPos, rFootTarget, rKneePole, THIGH_LEN, SHIN_LEN);

    this.leftHip.position.set(lHipPos.x, lHipPos.y, lHipPos.z);
    this.leftKnee.position.set(ikL.mid.x, ikL.mid.y, ikL.mid.z);
    this.leftFoot.position.set(ikL.end.x, ikL.end.y, ikL.end.z);

    this.rightHip.position.set(rHipPos.x, rHipPos.y, rHipPos.z);
    this.rightKnee.position.set(ikR.mid.x, ikR.mid.y, ikR.mid.z);
    this.rightFoot.position.set(ikR.end.x, ikR.end.y, ikR.end.z);

    this.alignSegment(this.lThighMesh, lHipPos, ikL.mid);
    this.alignSegment(this.lShinMesh, ikL.mid, ikL.end);
    this.alignSegment(this.rThighMesh, rHipPos, ikR.mid);
    this.alignSegment(this.rShinMesh, ikR.mid, ikR.end);

    // Hand IK targets (carrying bag, protesting, eating, working, or swinging walk).
    let lHandTarget: Vec3Like;
    let rHandTarget: Vec3Like;
    if (pose.protesting) {
      const pump = Math.sin(pose.elapsedTime * 5.2) * 0.08;
      lHandTarget = { x: -0.25, y: pelvisY + 0.15, z: 0.14 };
      rHandTarget = { x: 0.28, y: pelvisY + 0.85 + pump, z: 0.26 };
    } else if (isSleeping) {
      lHandTarget = { x: -0.26, y: 0.62, z: 0.1 };
      rHandTarget = { x: 0.26, y: 0.62, z: 0.1 };
    } else if (isSitting) {
      lHandTarget = { x: -0.18, y: pelvisY + 0.25, z: 0.36 };
      rHandTarget = { x: 0.18, y: pelvisY + 0.25 + (pose.posture === 'eat' ? Math.sin(pose.elapsedTime * 3.0) * 0.08 : 0), z: 0.36 };
    } else if (isWorking) {
      const tap = Math.sin(pose.elapsedTime * 6.5) * 0.04;
      lHandTarget = { x: -0.18, y: pelvisY + 0.34 + tap, z: 0.38 };
      rHandTarget = { x: 0.18, y: pelvisY + 0.34 - tap, z: 0.38 };
    } else {
      const swingL = Math.sin(this.stridePhase + Math.PI) * 0.24 * walkBlend;
      const swingR = pose.carryingBag ? 0.16 : Math.sin(this.stridePhase) * 0.24 * walkBlend;
      lHandTarget = { x: -0.27, y: pelvisY + 0.04, z: swingL };
      rHandTarget = { x: 0.27, y: pose.carryingBag ? pelvisY + 0.14 : pelvisY + 0.04, z: swingR };
    }

    const lArmIk = solveTwoBoneIk(lShPos, lHandTarget, { x: -0.45, y: pelvisY + 0.3, z: -0.45 }, UPPER_ARM_LEN, FOREARM_LEN);
    const rArmIk = solveTwoBoneIk(rShPos, rHandTarget, { x: 0.45, y: pelvisY + 0.3, z: -0.45 }, UPPER_ARM_LEN, FOREARM_LEN);

    this.leftShoulder.position.set(lShPos.x, lShPos.y, lShPos.z);
    this.leftElbow.position.set(lArmIk.mid.x, lArmIk.mid.y, lArmIk.mid.z);
    this.leftHand.position.set(lArmIk.end.x, lArmIk.end.y, lArmIk.end.z);

    this.rightShoulder.position.set(rShPos.x, rShPos.y, rShPos.z);
    this.rightElbow.position.set(rArmIk.mid.x, rArmIk.mid.y, rArmIk.mid.z);
    this.rightHand.position.set(rArmIk.end.x, rArmIk.end.y, rArmIk.end.z);

    this.alignSegment(this.lUpperArmMesh, lShPos, lArmIk.mid);
    this.alignSegment(this.lForearmMesh, lArmIk.mid, lArmIk.end);
    this.alignSegment(this.rUpperArmMesh, rShPos, rArmIk.mid);
    this.alignSegment(this.rForearmMesh, rArmIk.mid, rArmIk.end);

    // Look-At IK on neck/head clamped softly to [-50 deg, +50 deg].
    let desiredHeadYaw = 0;
    if (pose.lookAtTarget) {
      const worldTargetYaw = Math.atan2(pose.lookAtTarget.x - pose.x, pose.lookAtTarget.z - pose.z);
      let rel = worldTargetYaw - pose.yaw;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      desiredHeadYaw = Math.max(-0.85, Math.min(0.85, rel));
    }
    this.head.rotation.y = this.headYawSpring.step(desiredHeadYaw, 8, dt);
  }

  private alignSegment(mesh: THREE.Mesh, a: Vec3Like, b: Vec3Like): void {
    this.tmpA.set(a.x, a.y, a.z);
    this.tmpB.set(b.x, b.y, b.z);
    this.tmpDir.subVectors(this.tmpB, this.tmpA);
    const len = this.tmpDir.length();
    if (len < 0.001) {
      return;
    }
    mesh.position.addVectors(this.tmpA, this.tmpB).multiplyScalar(0.5);
    mesh.scale.set(1, len, 1);
    this.tmpDir.multiplyScalar(1 / len);
    mesh.quaternion.setFromUnitVectors(this.upAxis, this.tmpDir);
  }

  public dispose(): void {
    this.ownedGeos.forEach((g) => g.dispose());
    this.ownedMats.forEach((m) => m.dispose());
  }
}

function resolveOutfitColors(role: OutfitRole, seed: number): { top: number; pants: number; accent: number } {
  switch (role) {
    case 'clerk':
      return { top: 0x2f855a, pants: 0x2d3748, accent: 0x34d399 };
    case 'factory':
      return { top: 0xd97706, pants: 0x374151, accent: 0xfef08a };
    case 'office':
      return { top: 0x2c4257, pants: 0x1f2937, accent: 0x60a5fa };
    case 'doctor':
      return { top: 0xeef2f6, pants: 0x4b5563, accent: 0x34d399 };
    case 'police':
      return { top: 0x1e3a5f, pants: 0x111827, accent: 0x3b82f6 };
    case 'firefighter':
      return { top: 0x991b1b, pants: 0x1f2937, accent: 0xfacc15 };
    case 'official':
      return { top: 0x1f2937, pants: 0x111827, accent: 0xd4af37 };
    case 'civilian':
    default: {
      const tops = [0x3b82f6, 0x10b981, 0xe15f41, 0xd98a4c, 0x546e7a, 0x8b6f4e, 0x4b77be];
      const pants = [0x2b3440, 0x3f4752, 0x4b3f35, 0x1e293b];
      return {
        top: tops[seed % tops.length] ?? 0x3b82f6,
        pants: pants[(seed * 2) % pants.length] ?? 0x2b3440,
        accent: 0x34d399,
      };
    }
  }
}
