import * as THREE from 'three';

export interface ProceduralTextureSet {
  asphaltMap: THREE.CanvasTexture;
  asphaltBump: THREE.CanvasTexture;
  sidewalkMap: THREE.CanvasTexture;
  sidewalkBump: THREE.CanvasTexture;
  stuccoBump: THREE.CanvasTexture;
  brickMap: THREE.CanvasTexture;
  brickBump: THREE.CanvasTexture;
  woodFloorMap: THREE.CanvasTexture;
  woodFloorBump: THREE.CanvasTexture;
  tileFloorMap: THREE.CanvasTexture;
  concreteMap: THREE.CanvasTexture;
  roofTileBump: THREE.CanvasTexture;
}

/**
 * Generates crisp procedural PBR textures in memory using HTML Canvas so the
 * city achieves rich low-poly realistic micro-detail with zero external fetches.
 */
export class ProceduralMaterials {
  public readonly textures: ProceduralTextureSet;
  public readonly asphaltMat: THREE.MeshStandardMaterial;
  public readonly sidewalkMat: THREE.MeshStandardMaterial;
  public readonly curbMat: THREE.MeshStandardMaterial;
  public readonly roadMarkingWhite: THREE.MeshStandardMaterial;
  public readonly roadMarkingYellow: THREE.MeshStandardMaterial;
  public readonly glassExteriorMat: THREE.MeshPhysicalMaterial;
  public readonly glassInteriorMat: THREE.MeshPhysicalMaterial;
  public readonly woodFloorMat: THREE.MeshStandardMaterial;
  public readonly tileFloorMat: THREE.MeshStandardMaterial;
  public readonly concreteFloorMat: THREE.MeshStandardMaterial;
  public readonly metalDarkMat: THREE.MeshStandardMaterial;
  public readonly metalBrushedMat: THREE.MeshStandardMaterial;
  public readonly bridgeDeckMat: THREE.MeshStandardMaterial;

  public constructor() {
    this.textures = {
      asphaltMap: this.createAsphaltTexture(false),
      asphaltBump: this.createAsphaltTexture(true),
      sidewalkMap: this.createSidewalkTexture(false),
      sidewalkBump: this.createSidewalkTexture(true),
      stuccoBump: this.createStuccoBump(),
      brickMap: this.createBrickTexture(false),
      brickBump: this.createBrickTexture(true),
      woodFloorMap: this.createWoodFloorTexture(false),
      woodFloorBump: this.createWoodFloorTexture(true),
      tileFloorMap: this.createTileFloorTexture(),
      concreteMap: this.createConcreteTexture(),
      roofTileBump: this.createRoofTileBump(),
    };

    this.asphaltMat = new THREE.MeshStandardMaterial({
      name: 'AsphaltMat',
      map: this.textures.asphaltMap,
      bumpMap: this.textures.asphaltBump,
      bumpScale: 0.035,
      roughness: 0.91,
      metalness: 0.04,
      color: 0xffffff,
    });

    this.sidewalkMat = new THREE.MeshStandardMaterial({
      name: 'SidewalkMat',
      map: this.textures.sidewalkMap,
      bumpMap: this.textures.sidewalkBump,
      bumpScale: 0.03,
      roughness: 0.85,
      metalness: 0.03,
      color: 0xd8dce0,
    });

    this.curbMat = new THREE.MeshStandardMaterial({
      name: 'CurbMat',
      color: 0x9aa2ab,
      roughness: 0.86,
      metalness: 0.04,
      bumpMap: this.textures.stuccoBump,
      bumpScale: 0.02,
    });

    this.roadMarkingWhite = new THREE.MeshStandardMaterial({
      name: 'RoadMarkingWhite',
      color: 0xebeff4,
      roughness: 0.65,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });

    this.roadMarkingYellow = new THREE.MeshStandardMaterial({
      name: 'RoadMarkingYellow',
      color: 0xe6b843,
      roughness: 0.65,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });

    this.glassExteriorMat = new THREE.MeshPhysicalMaterial({
      name: 'GlassExteriorMat',
      color: 0xb7d8f0,
      roughness: 0.08,
      metalness: 0.1,
      transparent: true,
      opacity: 0.30,
      reflectivity: 0.92,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.glassInteriorMat = new THREE.MeshPhysicalMaterial({
      name: 'GlassInteriorMat',
      color: 0xcbe4f4,
      roughness: 0.12,
      metalness: 0.05,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.woodFloorMat = new THREE.MeshStandardMaterial({
      name: 'WoodFloorMat',
      map: this.textures.woodFloorMap,
      bumpMap: this.textures.woodFloorBump,
      bumpScale: 0.025,
      roughness: 0.72,
      metalness: 0.02,
    });

    this.tileFloorMat = new THREE.MeshStandardMaterial({
      name: 'TileFloorMat',
      map: this.textures.tileFloorMap,
      roughness: 0.56,
      metalness: 0.06,
    });

    this.concreteFloorMat = new THREE.MeshStandardMaterial({
      name: 'ConcreteFloorMat',
      map: this.textures.concreteMap,
      roughness: 0.88,
      metalness: 0.05,
    });

    this.metalDarkMat = new THREE.MeshStandardMaterial({
      name: 'MetalDarkMat',
      color: 0x2a313a,
      roughness: 0.42,
      metalness: 0.78,
    });

    this.metalBrushedMat = new THREE.MeshStandardMaterial({
      name: 'MetalBrushedMat',
      color: 0x8e99a6,
      roughness: 0.34,
      metalness: 0.85,
    });

    this.bridgeDeckMat = new THREE.MeshStandardMaterial({
      name: 'BridgeDeckMat',
      map: this.textures.concreteMap,
      color: 0xc0c5cc,
      roughness: 0.82,
      metalness: 0.08,
    });
  }

  private createCanvas(size = 256): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to create 2D canvas context for procedural texture');
    }
    return { canvas, ctx };
  }

  private finalizeTexture(canvas: HTMLCanvasElement, repeatX: number, repeatY: number, isColor: boolean): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 4;
    if (isColor) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.needsUpdate = true;
    return tex;
  }

  private createAsphaltTexture(isBump: boolean): THREE.CanvasTexture {
    const size = 256;
    const { canvas, ctx } = this.createCanvas(size);
    ctx.fillStyle = isBump ? '#808080' : '#2d333b';
    ctx.fillRect(0, 0, size, size);

    // Deterministic pseudo-random aggregate speckle.
    let s = 1337;
    const rand = (): number => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let i = 0; i < 6500; i += 1) {
      const x = Math.floor(rand() * size);
      const y = Math.floor(rand() * size);
      const v = isBump ? Math.floor(96 + rand() * 88) : Math.floor(38 + rand() * 26);
      const b = isBump ? v : Math.floor(v * 1.14);
      ctx.fillStyle = `rgb(${v},${isBump ? v : v + 4},${b})`;
      const r = rand() > 0.85 ? 2 : 1;
      ctx.fillRect(x, y, r, r);
    }

    if (!isBump) {
      // Subtle tire wear polish streaks.
      const grad = ctx.createLinearGradient(0, 0, size, 0);
      grad.addColorStop(0.0, 'rgba(0,0,0,0.08)');
      grad.addColorStop(0.25, 'rgba(255,255,255,0.04)');
      grad.addColorStop(0.5, 'rgba(0,0,0,0.06)');
      grad.addColorStop(0.75, 'rgba(255,255,255,0.04)');
      grad.addColorStop(1.0, 'rgba(0,0,0,0.08)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
    }
    return this.finalizeTexture(canvas, 1, 1, !isBump);
  }

  private createSidewalkTexture(isBump: boolean): THREE.CanvasTexture {
    const size = 256;
    const { canvas, ctx } = this.createCanvas(size);
    ctx.fillStyle = isBump ? '#a0a0a0' : '#aeb6bf';
    ctx.fillRect(0, 0, size, size);

    const step = 64;
    for (let y = 0; y < size; y += step) {
      for (let x = 0; x < size; x += step) {
        const shade = ((x * 7 + y * 13) % 19) - 9;
        if (isBump) {
          const b = 152 + shade * 2;
          ctx.fillStyle = `rgb(${b},${b},${b})`;
        } else {
          ctx.fillStyle = `rgb(${172 + shade},${178 + shade},${184 + shade})`;
        }
        ctx.fillRect(x + 2, y + 2, step - 4, step - 4);
      }
    }
    ctx.strokeStyle = isBump ? '#444444' : '#7a828c';
    ctx.lineWidth = 3;
    for (let i = 0; i <= size; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
    return this.finalizeTexture(canvas, 2, 2, !isBump);
  }

  private createStuccoBump(): THREE.CanvasTexture {
    const size = 128;
    const { canvas, ctx } = this.createCanvas(size);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, size, size);
    let s = 9001;
    const rand = (): number => {
      s = (s * 48271) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let i = 0; i < 3200; i += 1) {
      const v = Math.floor(108 + rand() * 52);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(Math.floor(rand() * size), Math.floor(rand() * size), 2, 2);
    }
    return this.finalizeTexture(canvas, 2, 2, false);
  }

  private createBrickTexture(isBump: boolean): THREE.CanvasTexture {
    const size = 256;
    const { canvas, ctx } = this.createCanvas(size);
    ctx.fillStyle = isBump ? '#484848' : '#b7afa3';
    ctx.fillRect(0, 0, size, size);
    const brickW = 64;
    const brickH = 32;
    let s = 4123;
    const rand = (): number => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let row = 0; row < size / brickH; row += 1) {
      const offset = (row % 2) * (brickW / 2);
      for (let col = -1; col <= size / brickW; col += 1) {
        const x = col * brickW + offset;
        const y = row * brickH;
        const jitter = (rand() - 0.5) * 26;
        if (isBump) {
          const v = Math.floor(165 + jitter);
          ctx.fillStyle = `rgb(${v},${v},${v})`;
        } else {
          ctx.fillStyle = `rgb(${Math.floor(156 + jitter)},${Math.floor(92 + jitter * 0.6)},${Math.floor(74 + jitter * 0.5)})`;
        }
        ctx.fillRect(x + 2, y + 2, brickW - 4, brickH - 4);
      }
    }
    return this.finalizeTexture(canvas, 2, 2, !isBump);
  }

  private createWoodFloorTexture(isBump: boolean): THREE.CanvasTexture {
    const size = 256;
    const { canvas, ctx } = this.createCanvas(size);
    const plankH = 32;
    let s = 7331;
    const rand = (): number => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let row = 0; row < size / plankH; row += 1) {
      const tone = (rand() - 0.5) * 26;
      if (isBump) {
        const v = Math.floor(150 + tone);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
      } else {
        ctx.fillStyle = `rgb(${Math.floor(154 + tone)},${Math.floor(114 + tone * 0.8)},${Math.floor(76 + tone * 0.6)})`;
      }
      ctx.fillRect(0, row * plankH, size, plankH - 1);
      ctx.fillStyle = isBump ? '#505050' : 'rgba(65,42,24,0.45)';
      ctx.fillRect(0, (row + 1) * plankH - 2, size, 2);
      const seamX = Math.floor(rand() * size);
      ctx.fillRect(seamX, row * plankH, 2, plankH);
    }
    return this.finalizeTexture(canvas, 2, 2, !isBump);
  }

  private createTileFloorTexture(): THREE.CanvasTexture {
    const size = 256;
    const { canvas, ctx } = this.createCanvas(size);
    const step = 64;
    for (let y = 0; y < size; y += step) {
      for (let x = 0; x < size; x += step) {
        const alt = ((x + y) / step) % 2 === 0;
        ctx.fillStyle = alt ? '#dfe4e8' : '#cbd3db';
        ctx.fillRect(x, y, step, step);
        ctx.strokeStyle = '#9aa5b1';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, step - 2, step - 2);
      }
    }
    return this.finalizeTexture(canvas, 2, 2, true);
  }

  private createConcreteTexture(): THREE.CanvasTexture {
    const size = 256;
    const { canvas, ctx } = this.createCanvas(size);
    ctx.fillStyle = '#8b9299';
    ctx.fillRect(0, 0, size, size);
    let s = 2219;
    const rand = (): number => {
      s = (s * 16807) % 2147483647;
      return (s - 1) / 2147483646;
    };
    for (let i = 0; i < 4200; i += 1) {
      const v = Math.floor(118 + rand() * 44);
      ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
      ctx.fillRect(Math.floor(rand() * size), Math.floor(rand() * size), 2, 2);
    }
    ctx.strokeStyle = 'rgba(72,78,86,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, size, size);
    ctx.beginPath();
    ctx.moveTo(size * 0.5, 0);
    ctx.lineTo(size * 0.5, size);
    ctx.stroke();
    return this.finalizeTexture(canvas, 2, 2, true);
  }

  private createRoofTileBump(): THREE.CanvasTexture {
    const size = 128;
    const { canvas, ctx } = this.createCanvas(size);
    ctx.fillStyle = '#606060';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 16) {
      const grad = ctx.createLinearGradient(0, y, 0, y + 16);
      grad.addColorStop(0, '#c8c8c8');
      grad.addColorStop(1, '#585858');
      ctx.fillStyle = grad;
      ctx.fillRect(0, y, size, 15);
    }
    return this.finalizeTexture(canvas, 3, 2, false);
  }

  public dispose(): void {
    Object.values(this.textures).forEach((tex) => tex.dispose());
    this.asphaltMat.dispose();
    this.sidewalkMat.dispose();
    this.curbMat.dispose();
    this.roadMarkingWhite.dispose();
    this.roadMarkingYellow.dispose();
    this.glassExteriorMat.dispose();
    this.glassInteriorMat.dispose();
    this.woodFloorMat.dispose();
    this.tileFloorMat.dispose();
    this.concreteFloorMat.dispose();
    this.metalDarkMat.dispose();
    this.metalBrushedMat.dispose();
    this.bridgeDeckMat.dispose();
  }
}
