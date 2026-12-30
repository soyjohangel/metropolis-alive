import './ui/styles.css';
import * as THREE from 'three';
import { Clock } from './core/Clock';
import { EventBus } from './core/EventBus';
import { QualityConfig, QualityPresetId } from './core/QualityConfig';
import { SeededRng } from './core/SeededRng';
import { TerrainGenerator } from './world/TerrainGenerator';
import { CityLightingManager } from './world/CityLightingManager';
import { PhysicsWorld, COLLISION_GROUP } from './physics/PhysicsWorld';
import { DemolitionPhysics } from './physics/DemolitionPhysics';
import { DynamicStreetProps } from './physics/DynamicStreetProps';
import { ProceduralMaterials } from './graphics/ProceduralMaterials';
import { AtmosphereSystem } from './graphics/AtmosphereSystem';
import { PostProcessingPipeline } from './graphics/PostProcessingPipeline';
import { createWaterMaterial } from './graphics/shaders/WaterShader';
import { createFoliageWindMaterial, updateGlobalWindUniforms } from './graphics/shaders/FoliageWindShader';
import { SmokeEmitter, VolumetricSmokeSystem } from './graphics/shaders/VolumetricSmokeShader';
import { BUILDING_CATALOG, BuildingTypeId } from './city/BuildingCatalog';
import { evaluateBuildingEvolution } from './city/BuildingEvolution';
import { GridMap, ROAD_DIR } from './city/GridMap';
import { RoadNetwork, ROAD_SURFACE_Y, SIDEWALK_SURFACE_Y } from './city/RoadNetwork';
import {
  buildInteriorBlueprint,
  InteriorSlotRegistry,
} from './city/InteriorLayoutBuilder';
import { ArchitecturalCutawayController } from './city/ArchitecturalCutaway';
import {
  buildBuildingVisual,
  BuiltBuildingVisual,
  updateBuildingVisual,
} from './city/ProceduralArchitecture';
import { MarketEngine } from './economy/MarketEngine';
import { stepBusinessProduction } from './economy/BusinessAgent';
import { GovernmentSystem } from './government/GovernmentSystem';
import { PublicServicesSystem } from './government/PublicServices';
import { PoliticsAndApproval } from './government/PoliticsAndApproval';
import { CitizenManager } from './citizens/CitizenManager';
import { ACTIVITY_LABELS, CitizenProfile } from './citizens/CitizenProfile';
import { CitizenLodRenderer } from './animation/CitizenLodRenderer';
import { TrafficManager } from './traffic/TrafficManager';
import { CityCameraController } from './camera/CityCameraController';
import { ProceduralCityAudio } from './audio/ProceduralCityAudio';
import { SaveManager, CitySaveDataV1 } from './persistence/SaveManager';
import { BuildToolId, HudController, InspectorEntityData } from './ui/HudController';
import { DataOverlayMode } from './ui/EconomyGovPanels';

interface SignalVisualHandle {
  intersectionId: string;
  nsGreenMat: THREE.MeshStandardMaterial;
  nsYellowMat: THREE.MeshStandardMaterial;
  nsRedMat: THREE.MeshStandardMaterial;
  ewGreenMat: THREE.MeshStandardMaterial;
  ewYellowMat: THREE.MeshStandardMaterial;
  ewRedMat: THREE.MeshStandardMaterial;
}

class MetropolisAliveApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly cameraCtrl: CityCameraController;
  private readonly quality: QualityConfig;
  private readonly postFx: PostProcessingPipeline;
  private readonly atmosphere: AtmosphereSystem;
  private readonly materials: ProceduralMaterials;
  private readonly terrain: TerrainGenerator;
  private readonly clock: Clock;
  private readonly eventBus = new EventBus();
  private readonly audio = new ProceduralCityAudio();
  private readonly saveManager = new SaveManager();
  private readonly lighting: CityLightingManager;
  private readonly smoke: VolumetricSmokeSystem;

  private readonly physics: PhysicsWorld;
  private readonly demolition: DemolitionPhysics;
  private readonly streetProps: DynamicStreetProps;

  private readonly grid: GridMap;
  private readonly roadNetwork: RoadNetwork;
  private readonly slotRegistry = new InteriorSlotRegistry();
  private readonly cutaway = new ArchitecturalCutawayController(28);
  private readonly market: MarketEngine;
  private readonly gov: GovernmentSystem;
  private readonly services: PublicServicesSystem;
  private readonly politics: PoliticsAndApproval;
  private readonly citizens: CitizenManager;
  private readonly citizenRenderer: CitizenLodRenderer;
  private readonly traffic: TrafficManager;
  private readonly hud: HudController;

  private readonly buildingVisuals = new Map<string, BuiltBuildingVisual>();
  private readonly buildingEmitters = new Map<string, SmokeEmitter>();
  private readonly roadGroup = new THREE.Group();
  private readonly signalVisuals: SignalVisualHandle[] = [];
  private readonly overlayGroup = new THREE.Group();
  private readonly overlayTiles: Array<{ gx: number; gz: number; mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
  private waterMaterial: THREE.ShaderMaterial | null = null;

  // Demolition instanced debris visual pool
  private readonly debrisInstanced: THREE.InstancedMesh;
  private readonly debrisDummy = new THREE.Object3D();
  private readonly debrisColor = new THREE.Color();

  // Build hover ghost preview
  private readonly previewMesh: THREE.Mesh;
  private readonly previewMat: THREE.MeshBasicMaterial;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private activeTool: BuildToolId = 'inspect';
  private overlayMode: DataOverlayMode = 'none';
  private selectedEntity: { kind: 'building' | 'citizen' | 'vehicle'; id: string } | null = null;
  private followEntity: { kind: 'citizen' | 'vehicle' | 'building'; id: string } | null = null;

  private rafId = 0;
  private lastFrameMs = 0;
  private smoothedFps = 60;
  private hudRefreshTimer = 0;
  private logisticsTimer = 4.0;
  private lastPriceHour = -1;
  private disposed = false;

  public constructor(canvas: HTMLCanvasElement, physics: PhysicsWorld, terrain: TerrainGenerator) {
    this.canvas = canvas;
    this.terrain = terrain;
    this.physics = physics;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const gl = this.renderer.getContext() as WebGL2RenderingContext | null;
    const recPreset = QualityConfig.detectRecommendedPreset(gl);
    this.quality = new QualityConfig(recPreset);

    this.camera = new THREE.PerspectiveCamera(46, window.innerWidth / Math.max(1, window.innerHeight), 0.35, 760);
    this.cameraCtrl = new CityCameraController(this.camera, canvas);

    this.clock = new Clock({ initialHourFloat: 9.25, initialDay: 1, simMinutesPerRealSecond: 4.0 });
    this.materials = new ProceduralMaterials();
    this.atmosphere = new AtmosphereSystem(this.scene, this.renderer, this.quality.getPreset().shadowMapSize);
    this.postFx = new PostProcessingPipeline(this.renderer, this.scene, this.camera, this.quality);
    this.lighting = new CityLightingManager(this.scene);
    this.smoke = new VolumetricSmokeSystem(420);
    this.scene.add(this.smoke.mesh);

    this.demolition = new DemolitionPhysics(this.physics, 140);
    this.streetProps = new DynamicStreetProps(this.scene, this.physics);

    this.grid = new GridMap(this.terrain);
    this.roadNetwork = new RoadNetwork(this.grid);
    this.market = new MarketEngine(this.eventBus);
    this.gov = new GovernmentSystem(14500, this.eventBus);
    this.services = new PublicServicesSystem(this.eventBus);
    this.politics = new PoliticsAndApproval(this.eventBus, 5);
    this.citizens = new CitizenManager(
      this.grid,
      this.roadNetwork,
      this.slotRegistry,
      this.market,
      this.gov,
      this.services,
    );
    this.citizenRenderer = new CitizenLodRenderer(this.scene, 120);
    this.traffic = new TrafficManager(this.roadNetwork, this.scene, this.physics);

    this.roadGroup.name = 'RoadNetworkVisuals';
    this.scene.add(this.roadGroup);
    this.overlayGroup.name = 'DataOverlays';
    this.scene.add(this.overlayGroup);

    // Debris instanced mesh pool reflecting real Rapier3D chunks.
    const debrisGeo = new THREE.BoxGeometry(1, 1, 1);
    const debrisMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
    this.debrisInstanced = new THREE.InstancedMesh(debrisGeo, debrisMat, 140);
    this.debrisInstanced.count = 0;
    this.debrisInstanced.castShadow = true;
    this.debrisInstanced.receiveShadow = true;
    this.scene.add(this.debrisInstanced);

    // Build preview ghost block.
    this.previewMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.previewMesh = new THREE.Mesh(new THREE.BoxGeometry(8.5, 4, 8.5), this.previewMat);
    this.previewMesh.visible = false;
    this.scene.add(this.previewMesh);

    const hudRoot = document.getElementById('hud-root');
    if (!hudRoot) throw new Error('Missing #hud-root');

    this.hud = new HudController(hudRoot, this.gov, this.quality, {
      onSpeedChange: (s) => this.clock.setSpeed(s),
      onToolSelect: (t) => {
        this.activeTool = t;
        this.previewMesh.visible = false;
      },
      onFloorSelect: (mode) => this.cutaway.setFloorSelection(mode),
      onFollowToggle: (kind, id) => this.toggleFollow(kind, id),
      onCloseInspector: () => {
        this.selectedEntity = null;
        this.followEntity = null;
        this.cameraCtrl.setFollowMode(false);
        this.cutaway.setSelectedBuilding(null);
        this.cutaway.setFollowedCitizenBuilding(null);
      },
      onToggleMute: () => {
        this.audio.unlock();
        this.audio.setMuted(!this.audio.isMuted());
      },
      onSave: () => this.handleSaveCity(),
      onLoad: () => this.handleLoadCity(),
      onClose: () => undefined,
      onTaxChange: (sector, rate) => {
        this.gov.setTaxRate(sector, rate);
      },
      onBudgetChange: (factor) => {
        this.gov.serviceBudgetFactor = factor;
      },
      onToggleOrdinance: (id) => {
        this.gov.toggleOrdinance(id);
        this.market.setFoodSubsidyDiscount(this.gov.getOrdinanceEffects().foodSubsidyFraction);
      },
      onIssueBond: () => {
        this.gov.issueBond(5000);
        this.hud.pushToast('info', 'Bono Emitido', 'Se incorporaron $5,000 a la tesoreria municipal.');
      },
      onRepayDebt: () => {
        const paid = this.gov.repayDebt(2500);
        this.hud.pushToast('success', 'Deuda Reducida', paid > 0 ? `Abono de $${Math.round(paid)} aplicado.` : 'Sin deuda pendiente o fondos.');
      },
      onQualityPreset: (presetId: QualityPresetId) => {
        this.quality.setPreset(presetId);
        const p = this.quality.getPreset();
        this.atmosphere.setShadowQuality(p.shadowMapSize, p.shadowsEnabled);
        this.postFx.applyQuality(p, this.quality.getEffectiveRenderScale(), this.quality.isDofActive());
        this.hud.pushToast('info', 'Calidad Grafica', `Preset activo: ${p.label}`);
      },
      onToggleTiltShift: (enabled) => {
        this.quality.setTiltShiftOverride(enabled);
        this.postFx.applyQuality(
          this.quality.getPreset(),
          this.quality.getEffectiveRenderScale(),
          this.quality.isDofActive(),
        );
      },
      onSetHour: (hour) => {
        this.clock.setTimeOfDay(hour);
      },
      onOverlayChange: (mode) => {
        this.overlayMode = mode;
        this.updateDataOverlayMesh();
      },
      onTriggerTestEmergency: (kind) => {
        const res = this.services.triggerEmergency(this.grid, kind);
        if (res?.dispatch) {
          this.traffic.dispatchEmergency(
            res.dispatch.vehicleKind,
            res.dispatch.stationX,
            res.dispatch.stationZ,
            res.dispatch.targetX,
            res.dispatch.targetZ,
            res.dispatch.emergencyId,
          );
          this.hud.pushToast('warning', 'Unidad Despachada', `Respuesta fisica en camino (${kind}).`);
        }
      },
    });

    this.wireEvents();
    this.buildTerrainAndWater();
    this.buildScenicForest();
    this.buildOverlayTiles();
    this.buildStarterCity();
    this.attachDomListeners();
    this.exposeDebugHandle();
  }

  private wireEvents(): void {
    this.traffic.onDeliveryCompleted((p) => {
      this.market.completeTruckDelivery(p.truckId, p.factoryId, p.marketId, p.good, p.quantity);
      this.hud.pushToast('success', 'Entrega Completada', `Camion abastecio ${p.quantity} u de ${p.good === 'food' ? 'alimentos' : 'bienes'}.`);
    });

    this.traffic.onEmergencyArrived((emgId) => {
      this.services.resolveEmergency(emgId);
      this.hud.pushToast('success', 'Emergencia Resuelta', 'La unidad municipal completo la atencion.');
    });

    this.eventBus.on('purchase:completed', () => {
      this.audio.playMarketPing();
    });
    this.eventBus.on('protest:started', (ev) => {
      this.hud.pushToast('alert', 'Protesta en Alcaldia', `${ev.participants} ciudadanos: ${ev.reason}`);
    });
    this.eventBus.on('election:completed', (ev) => {
      this.hud.pushToast(
        ev.reElected ? 'success' : 'warning',
        `Elecciones Dia ${ev.day}`,
        `${ev.reElected ? 'Mandato renovado' : 'Cambio de gestion'} (${ev.approval}% aprobacion).`,
      );
    });
    this.eventBus.on('ordinance:toggled', (ev) => {
      this.hud.pushToast('info', 'Ordenanza', `${ev.label}: ${ev.active ? 'Activada' : 'Desactivada'}`);
    });
    this.eventBus.on('ui:notify', (ev) => {
      this.hud.pushToast(ev.level, ev.title, ev.message);
    });
  }

  private buildTerrainAndWater(): void {
    const cfg = this.terrain.config;
    const geo = new THREE.PlaneGeometry(cfg.worldSize, cfg.worldSize, cfg.segments, cfg.segments);
    geo.rotateX(-Math.PI * 0.5);

    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const heights = this.terrain.getHeightsArray();

    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = heights[i] ?? this.terrain.sampleHeight(x, z);
      pos.setY(i, h);
      const [r, g, b] = this.terrain.getBiomeColor(x, z, h);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrainMat = new THREE.MeshStandardMaterial({
      name: 'TerrainMat',
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.02,
      flatShading: true,
    });
    const terrainMesh = new THREE.Mesh(geo, terrainMat);
    terrainMesh.name = 'TerrainMesh';
    terrainMesh.receiveShadow = true;
    this.scene.add(terrainMesh);

    // River ribbon mesh with real channel depth attribute for Beer-Lambert WaterShader.
    const riverSegZ = 96;
    const riverSegX = 24;
    const waterWidth = 38;
    const waterGeo = new THREE.PlaneGeometry(waterWidth, cfg.worldSize, riverSegX, riverSegZ);
    waterGeo.rotateX(-Math.PI * 0.5);
    const wPos = waterGeo.getAttribute('position') as THREE.BufferAttribute;
    const depths = new Float32Array(wPos.count);

    for (let i = 0; i < wPos.count; i += 1) {
      const localX = wPos.getX(i);
      const z = wPos.getZ(i);
      const worldX = this.terrain.getRiverCenterX(z) + localX;
      wPos.setX(i, worldX);
      wPos.setY(i, cfg.waterLevel);
      const bedY = this.terrain.sampleHeight(worldX, z);
      depths[i] = Math.max(0.0, cfg.waterLevel - bedY);
    }
    waterGeo.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
    waterGeo.computeVertexNormals();

    this.waterMaterial = createWaterMaterial();
    const waterMesh = new THREE.Mesh(waterGeo, this.waterMaterial);
    waterMesh.name = 'ScenicRiverWater';
    waterMesh.renderOrder = 2;
    this.scene.add(waterMesh);
  }

  private buildScenicForest(): void {
    const rng = new SeededRng(8842);
    const maxTrees = 180;
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1.9, 6);
    trunkGeo.translate(0, 0.95, 0);
    const crownGeo = new THREE.ConeGeometry(1.55, 3.6, 7);
    crownGeo.translate(0, 3.2, 0);

    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c422c, roughness: 0.92, flatShading: true });
    const crownMat = createFoliageWindMaterial({ color: 0x326a40, swayScale: 0.85, heightMask: 0.05 });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, maxTrees);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, maxTrees);
    trunks.castShadow = true;
    crowns.castShadow = true;
    const dummy = new THREE.Object3D();
    const c = new THREE.Color();
    let count = 0;

    for (let attempt = 0; attempt < 900 && count < maxTrees; attempt += 1) {
      const x = rng.range(-138, 138);
      const z = rng.range(-138, 138);
      // Keep buildable city grid & river clear.
      if (x > -80 && x < 76 && z > -80 && z < 80) continue;
      if (this.terrain.getRiverSignedDistance(x, z) < 5.5) continue;
      const y = this.terrain.sampleHeight(x, z);
      if (y < this.terrain.config.waterLevel + 0.4) continue;

      const s = rng.range(0.85, 1.55);
      dummy.position.set(x, y - 0.1, z);
      dummy.rotation.set(0, rng.range(0, Math.PI * 2), 0);
      dummy.scale.set(s, s * rng.range(0.9, 1.25), s);
      dummy.updateMatrix();
      trunks.setMatrixAt(count, dummy.matrix);
      crowns.setMatrixAt(count, dummy.matrix);
      c.setHSL(rng.range(0.28, 0.37), rng.range(0.32, 0.46), rng.range(0.26, 0.38));
      crowns.setColorAt(count, c);
      count += 1;
    }

    trunks.count = count;
    crowns.count = count;
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    this.scene.add(trunks, crowns);
  }

  private buildOverlayTiles(): void {
    const geo = new THREE.PlaneGeometry(this.grid.tileSize - 0.4, this.grid.tileSize - 0.4);
    geo.rotateX(-Math.PI * 0.5);
    for (const tile of this.grid.tiles) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x34d399,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(tile.worldX, Math.max(0.22, tile.baseY + 0.22), tile.worldZ);
      m.visible = false;
      this.overlayGroup.add(m);
      this.overlayTiles.push({ gx: tile.gx, gz: tile.gz, mesh: m, mat });
    }
  }

  private updateDataOverlayMesh(): void {
    const show = this.overlayMode !== 'none';
    for (const entry of this.overlayTiles) {
      entry.mesh.visible = show;
      if (!show) continue;
      const tile = this.grid.getTile(entry.gx, entry.gz);
      if (!tile) continue;
      let val = 0;
      if (this.overlayMode === 'landValue') {
        val = tile.landValue;
        entry.mat.color.setHSL(0.36 * val, 0.8, 0.46);
      } else if (this.overlayMode === 'pollution') {
        val = tile.pollution;
        entry.mat.color.setHSL(0.08 * (1 - val), 0.85, 0.48);
        entry.mat.opacity = 0.1 + val * 0.6;
        continue;
      } else if (this.overlayMode === 'services') {
        val = (tile.healthCoverage + tile.policeCoverage + tile.fireCoverage + tile.parkCoverage) * 0.25;
        entry.mat.color.setHSL(0.55 - (1 - val) * 0.48, 0.82, 0.5);
      }
      entry.mat.opacity = 0.36;
    }
  }

  private buildStarterCity(): void {
    // Lay out a vibrant main avenue loop + scenic bridge across the East river.
    const addRoadLine = (x0: number, z0: number, x1: number, z1: number): void => {
      const dx = Math.sign(x1 - x0);
      const dz = Math.sign(z1 - z0);
      let x = x0;
      let z = z0;
      while (true) {
        this.grid.placeRoad(x, z);
        if (x === x1 && z === z1) break;
        x += dx;
        z += dz;
      }
    };

    // East-West avenues spanning across the river via arched bridge at gz = 7.
    addRoadLine(3, 4, 10, 4);
    addRoadLine(3, 7, 14, 7);
    addRoadLine(3, 10, 10, 10);
    // North-South streets creating cozy walkable urban blocks.
    addRoadLine(3, 4, 3, 10);
    addRoadLine(6, 4, 6, 10);
    addRoadLine(9, 4, 9, 10);
    addRoadLine(10, 4, 10, 10);

    this.rebuildRoadVisuals();

    // Place rich starter city buildings with furnished interiors facing roads.
    const placements: Array<{ gx: number; gz: number; type: BuildingTypeId; level?: 1 | 2 | 3 }> = [
      // Civic & Central Square
      { gx: 7, gz: 6, type: 'city_hall' },
      { gx: 8, gz: 6, type: 'park' },
      { gx: 7, gz: 8, type: 'market', level: 2 },
      { gx: 8, gz: 8, type: 'cafe' },
      // Residential West neighborhood
      { gx: 4, gz: 5, type: 'house', level: 2 },
      { gx: 5, gz: 5, type: 'house', level: 1 },
      { gx: 4, gz: 6, type: 'apartment', level: 1 },
      { gx: 5, gz: 6, type: 'house', level: 1 },
      { gx: 4, gz: 8, type: 'house', level: 1 },
      { gx: 5, gz: 8, type: 'apartment', level: 1 },
      { gx: 4, gz: 9, type: 'house', level: 2 },
      { gx: 5, gz: 9, type: 'park' },
      // Commercial & Services
      { gx: 7, gz: 5, type: 'office', level: 1 },
      { gx: 8, gz: 5, type: 'clinic' },
      { gx: 7, gz: 9, type: 'police' },
      { gx: 8, gz: 9, type: 'fire_station' },
      // Industrial & Utilities along East/South edge
      { gx: 2, gz: 5, type: 'factory', level: 1 },
      { gx: 2, gz: 6, type: 'power_plant' },
      { gx: 2, gz: 8, type: 'water_tower' },
      // Riverfront scenic home on East bank across the bridge
      { gx: 14, gz: 6, type: 'house', level: 2 },
      { gx: 14, gz: 8, type: 'cafe' },
    ];

    for (const p of placements) {
      this.constructBuildingInternal(p.gx, p.gz, p.type, p.level ?? 1, false);
    }

    // Dynamic physical street props around market, plaza, and intersections.
    const maxProps = this.quality.getPreset().maxDynamicProps;
    const market = this.grid.getBuildingsByType('market')[0];
    if (market) {
      this.streetProps.spawnProp('crate', market.worldX - 3.6, 0.16, market.worldZ + 4.3, maxProps);
      this.streetProps.spawnProp('crate', market.worldX - 2.9, 0.16, market.worldZ + 4.3, maxProps);
      this.streetProps.spawnProp('trash_bin', market.worldX + 3.8, 0.16, market.worldZ + 4.2, maxProps);
    }
    const factory = this.grid.getBuildingsByType('factory')[0];
    if (factory) {
      this.streetProps.spawnProp('cone', factory.worldX + 4.2, 0.16, factory.worldZ - 2.2, maxProps);
      this.streetProps.spawnProp('cone', factory.worldX + 4.2, 0.16, factory.worldZ - 1.0, maxProps);
    }
    this.streetProps.spawnProp('bollard', 5.2, 0.16, 15.2, maxProps);
    this.streetProps.spawnProp('trash_bin', -14.2, 0.16, -4.4, maxProps);

    // Populate autonomous citizens into residential houses/apartments.
    this.citizens.populateForBuildings(26);
    for (const c of this.citizens.citizens) {
      this.citizenRenderer.registerCitizen(c.id, c.outfitRole, c.colorSeed);
    }

    // Spawn live commuter cars + city bus + one immediate delivery truck so traffic is vibrant!
    this.traffic.spawnInitialTraffic(7);
    const f = this.grid.getBuildingsByType('factory')[0];
    if (f && market && this.market.beginTruckShipment(f.id, market.id, 'food', 12)) {
      this.traffic.dispatchCargoTruck(f.worldX, f.worldZ, market.worldX, market.worldZ, f.id, market.id, 'food', 12);
    }
    this.grid.recomputeUrbanFields();
  }

  private constructBuildingInternal(
    gx: number,
    gz: number,
    typeId: BuildingTypeId,
    level: 1 | 2 | 3 = 1,
    chargeTreasury = true,
    customId?: string,
    customRotY?: number,
  ): boolean {
    const def = BUILDING_CATALOG[typeId];
    if (chargeTreasury && !this.gov.canAfford(def.cost)) {
      this.hud.pushToast('warning', 'Fondos Insuficientes', `Necesitas $${def.cost} para ${def.name}.`);
      return false;
    }

    const meta = this.grid.placeBuilding(gx, gz, typeId, {
      ...(customId !== undefined ? { id: customId } : {}),
      ...(customRotY !== undefined ? { rotY: customRotY } : {}),
      level,
      constructedDay: this.clock.getDayNumber(),
    });
    if (!meta) return false;

    if (chargeTreasury) {
      this.gov.spend(def.cost);
      this.audio.playConstructChime();
    }

    const bp = buildInteriorBlueprint(meta.id, meta.typeId, meta.level);
    this.slotRegistry.registerBlueprint(bp);
    this.market.registerBusiness(meta.id, meta.typeId, meta.level);

    // Register static Rapier floor slab collider so IK foot-locking rays land precisely on interior floors!
    this.physics.addStaticBox(
      `bldg_floor_${meta.id}`,
      meta.worldX,
      meta.worldY + 0.08,
      meta.worldZ,
      def.footprintW * 0.5,
      0.08,
      def.footprintD * 0.5,
      {
        rotationY: meta.rotY,
        group: COLLISION_GROUP.GROUND,
        registerAsFloor: true,
      },
    );

    const seed = meta.gx * 97 + meta.gz * 389 + meta.level * 13;
    const visual = buildBuildingVisual(
      bp,
      this.materials,
      meta.worldX,
      meta.worldY,
      meta.worldZ,
      meta.rotY,
      seed,
    );
    visual.root.traverse((obj) => {
      obj.userData.buildingId = meta.id;
    });
    this.scene.add(visual.root);
    this.buildingVisuals.set(meta.id, visual);

    this.cutaway.registerBuilding({
      buildingId: meta.id,
      baseY: meta.worldY,
      floorCount: bp.floorCount,
      floorHeight: bp.floorHeight,
      worldX: meta.worldX,
      worldZ: meta.worldZ,
    });

    if (visual.chimneyWorldOffset) {
      const worldChim = visual.chimneyWorldOffset.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), meta.rotY);
      const em = this.smoke.addEmitter({
        x: meta.worldX + worldChim.x,
        y: meta.worldY + worldChim.y,
        z: meta.worldZ + worldChim.z,
        rate: 4.5,
        color: 0xd0d4d8,
        minScale: 0.9,
        maxScale: 4.6,
        riseSpeed: 2.3,
        spread: 0.65,
      });
      this.buildingEmitters.set(meta.id, em);
    }

    if (chargeTreasury) {
      this.citizens.populateForBuildings(48);
      for (const c of this.citizens.citizens) {
        if (!this.citizenRenderer.getRig(c.id)) {
          this.citizenRenderer.registerCitizen(c.id, c.outfitRole, c.colorSeed);
        }
      }
      this.updateDataOverlayMesh();
      this.eventBus.emit('building:constructed', {
        buildingId: meta.id,
        typeId: meta.typeId,
        gridX: gx,
        gridZ: gz,
        cost: def.cost,
      });
    }
    return true;
  }

  private demolishBuilding(buildingId: string): void {
    const meta = this.grid.removeBuilding(buildingId);
    if (!meta) return;
    const def = BUILDING_CATALOG[meta.typeId];
    const visual = this.buildingVisuals.get(buildingId);
    const bp = this.slotRegistry.getBlueprint(buildingId);

    const totalH = (bp?.floorCount ?? 1) * def.floorHeight;
    // Physical Rapier3D debris collapse + volumetric dust burst + rumble!
    this.demolition.triggerDemolition({
      x: meta.worldX,
      y: meta.worldY,
      z: meta.worldZ,
      width: def.footprintW,
      height: totalH,
      depth: def.footprintD,
      wallColor: def.wallPalettes[0] ?? 0xc8c0b4,
      roofColor: def.roofColor,
    });
    this.smoke.spawnBurst(meta.worldX, meta.worldY + 1.4, meta.worldZ, 26, {
      color: 0xc2b8a8,
      spread: 3.4,
      riseSpeed: 2.8,
      startScale: 1.4,
      endScale: 6.2,
      life: 3.4,
      alpha: 0.45,
    });
    this.audio.playDemolitionRumble();

    const em = this.buildingEmitters.get(buildingId);
    if (em) {
      this.smoke.removeEmitter(em);
      this.buildingEmitters.delete(buildingId);
    }
    if (visual) {
      this.scene.remove(visual.root);
      visual.dispose();
      this.buildingVisuals.delete(buildingId);
    }
    this.physics.removeStaticBody(`bldg_floor_${buildingId}`);
    this.slotRegistry.unregisterBlueprint(buildingId);
    this.cutaway.unregisterBuilding(buildingId);
    this.market.unregisterBusiness(buildingId);
    this.citizens.onBuildingRemoved(buildingId);

    if (this.selectedEntity?.id === buildingId) {
      this.selectedEntity = null;
    }
    this.updateDataOverlayMesh();
    this.hud.pushToast('warning', 'Demolicion Fisica', `${def.name} demolida.`);
  }

  private rebuildRoadVisuals(): void {
    this.roadNetwork.rebuild();
    this.lighting.clearLamps();
    this.signalVisuals.length = 0;

    while (this.roadGroup.children.length > 0) {
      const child = this.roadGroup.children[0];
      if (!child) break;
      this.roadGroup.remove(child);
    }
    this.physics.removeStaticByPrefix('road_');

    const roadTiles = this.grid.getRoadTiles();
    const s = this.grid.tileSize;
    const roadW = 6.2;
    const sidewalkW = (s - roadW) * 0.5;
    const roadGeo = new THREE.BoxGeometry(s, 0.12, s);
    const swGeo = new THREE.BoxGeometry(s, 0.22, sidewalkW);
    const dashGeo = new THREE.BoxGeometry(0.16, 0.02, 1.4);
    const crosswalkGeo = new THREE.BoxGeometry(0.45, 0.025, 1.35);

    for (const tile of roadTiles) {
      const isBridge = tile.kind === 'bridge';
      const tileGroup = new THREE.Group();
      tileGroup.position.set(tile.worldX, 0, tile.worldZ);

      // Asphalt carriageway slab
      const deck = new THREE.Mesh(roadGeo, isBridge ? this.materials.bridgeDeckMat : this.materials.asphaltMat);
      deck.position.y = ROAD_SURFACE_Y - 0.06;
      deck.receiveShadow = true;
      tileGroup.add(deck);

      // Register Rapier static road collider so vehicle suspension and IK rays hit flush!
      this.physics.addStaticBox(`road_${tile.gx}_${tile.gz}`, tile.worldX, ROAD_SURFACE_Y - 0.1, tile.worldZ, s * 0.5, 0.1, s * 0.5, {
        group: COLLISION_GROUP.GROUND,
        registerAsFloor: true,
      });

      const hasN = (tile.roadMask & ROAD_DIR.N) !== 0;
      const hasS = (tile.roadMask & ROAD_DIR.S) !== 0;
      const hasE = (tile.roadMask & ROAD_DIR.E) !== 0;
      const hasW = (tile.roadMask & ROAD_DIR.W) !== 0;
      const deg = (hasN ? 1 : 0) + (hasS ? 1 : 0) + (hasE ? 1 : 0) + (hasW ? 1 : 0);

      // Raised concrete curbs & sidewalks on non-connected flanks.
      const addSidewalkSide = (rx: number, rz: number, rotY: number): void => {
        const sw = new THREE.Mesh(swGeo, this.materials.sidewalkMat);
        sw.position.set(rx, SIDEWALK_SURFACE_Y - 0.11, rz);
        sw.rotation.y = rotY;
        sw.receiveShadow = true;
        tileGroup.add(sw);
      };
      if (!hasN) addSidewalkSide(0, -(roadW * 0.5 + sidewalkW * 0.5), 0);
      if (!hasS) addSidewalkSide(0, roadW * 0.5 + sidewalkW * 0.5, 0);
      if (!hasE) addSidewalkSide(roadW * 0.5 + sidewalkW * 0.5, 0, Math.PI * 0.5);
      if (!hasW) addSidewalkSide(-(roadW * 0.5 + sidewalkW * 0.5), 0, Math.PI * 0.5);

      // Arched bridge side guardrails & piers over the river!
      if (isBridge) {
        const railGeo = new THREE.BoxGeometry(s, 0.95, 0.28);
        for (const sz of [-(s * 0.5 - 0.2), s * 0.5 - 0.2]) {
          const rail = new THREE.Mesh(railGeo, this.materials.curbMat);
          rail.position.set(0, 0.56, sz);
          rail.castShadow = true;
          tileGroup.add(rail);
        }
        const pier = new THREE.Mesh(new THREE.BoxGeometry(1.8, 3.6, s * 0.85), this.materials.bridgeDeckMat);
        pier.position.set(0, -1.8, 0);
        tileGroup.add(pier);
      }

      // Dashed yellow lane centerlines.
      if (deg <= 2) {
        if (hasN || hasS) {
          for (const dz of [-2.4, 2.4]) {
            const d = new THREE.Mesh(dashGeo, this.materials.roadMarkingYellow);
            d.position.set(0, ROAD_SURFACE_Y + 0.01, dz);
            tileGroup.add(d);
          }
        } else {
          for (const dx of [-2.4, 2.4]) {
            const d = new THREE.Mesh(dashGeo, this.materials.roadMarkingYellow);
            d.rotation.y = Math.PI * 0.5;
            d.position.set(dx, ROAD_SURFACE_Y + 0.01, 0);
            tileGroup.add(d);
          }
        }
      }

      // Zebra crosswalks + synchronized 3-lamp traffic lights at intersections!
      if (deg >= 3) {
        for (const sx of [-2.0, -1.0, 0, 1.0, 2.0]) {
          if (hasN) {
            const z = new THREE.Mesh(crosswalkGeo, this.materials.roadMarkingWhite);
            z.position.set(sx, ROAD_SURFACE_Y + 0.012, -3.7);
            tileGroup.add(z);
          }
          if (hasS) {
            const z = new THREE.Mesh(crosswalkGeo, this.materials.roadMarkingWhite);
            z.position.set(sx, ROAD_SURFACE_Y + 0.012, 3.7);
            tileGroup.add(z);
          }
        }
        for (const sz of [-2.0, -1.0, 0, 1.0, 2.0]) {
          if (hasE) {
            const z = new THREE.Mesh(crosswalkGeo, this.materials.roadMarkingWhite);
            z.rotation.y = Math.PI * 0.5;
            z.position.set(3.7, ROAD_SURFACE_Y + 0.012, sz);
            tileGroup.add(z);
          }
          if (hasW) {
            const z = new THREE.Mesh(crosswalkGeo, this.materials.roadMarkingWhite);
            z.rotation.y = Math.PI * 0.5;
            z.position.set(-3.7, ROAD_SURFACE_Y + 0.012, sz);
            tileGroup.add(z);
          }
        }
        this.addTrafficSignalPost(tileGroup, `${tile.gx},${tile.gz}`);
      } else if ((tile.gx + tile.gz) % 2 === 0) {
        // Place warm HDR streetlights along sidewalks.
        const lx = tile.worldX + (hasE || hasW ? 0 : 4.2);
        const lz = tile.worldZ + (hasE || hasW ? 4.2 : 0);
        const yaw = hasE || hasW ? -Math.PI * 0.5 : Math.PI;
        this.lighting.addStreetLamp(lx, SIDEWALK_SURFACE_Y, lz, yaw);
      }

      this.roadGroup.add(tileGroup);
    }
  }

  private addTrafficSignalPost(parent: THREE.Group, intersectionId: string): void {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 3.8, 6), this.materials.metalDarkMat);
    post.position.set(3.9, 1.9, 3.9);
    parent.add(post);

    const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.92, 0.36), this.materials.metalDarkMat);
    head.position.set(3.9, 3.65, 3.9);
    parent.add(head);

    const mkMat = (color: number): THREE.MeshStandardMaterial =>
      new THREE.MeshStandardMaterial({ color: 0x161b22, emissive: color, emissiveIntensity: 0.1 });

    const nsR = mkMat(0xef4444);
    const nsY = mkMat(0xf59e0b);
    const nsG = mkMat(0x22c55e);
    const ewR = mkMat(0xef4444);
    const ewY = mkMat(0xf59e0b);
    const ewG = mkMat(0x22c55e);

    const lampGeo = new THREE.SphereGeometry(0.1, 6, 6);
    const addBulb = (y: number, ox: number, oz: number, m: THREE.MeshStandardMaterial): void => {
      const b = new THREE.Mesh(lampGeo, m);
      b.position.set(3.9 + ox, y, 3.9 + oz);
      parent.add(b);
    };
    addBulb(3.92, 0, 0.19, nsR);
    addBulb(3.65, 0, 0.19, nsY);
    addBulb(3.38, 0, 0.19, nsG);
    addBulb(3.92, 0.19, 0, ewR);
    addBulb(3.65, 0.19, 0, ewY);
    addBulb(3.38, 0.19, 0, ewG);

    this.signalVisuals.push({
      intersectionId,
      nsRedMat: nsR,
      nsYellowMat: nsY,
      nsGreenMat: nsG,
      ewRedMat: ewR,
      ewYellowMat: ewY,
      ewGreenMat: ewG,
    });
  }

  private toggleFollow(kind: 'citizen' | 'vehicle' | 'building', id: string): void {
    if (this.followEntity?.id === id) {
      this.followEntity = null;
      this.cameraCtrl.setFollowMode(false);
      this.cutaway.setFollowedCitizenBuilding(null);
      return;
    }
    this.followEntity = { kind, id };
    this.cameraCtrl.setFollowMode(true);
    if (kind === 'building') {
      const b = this.grid.buildings.get(id);
      if (b) {
        this.cameraCtrl.focusOn(b.worldX, b.worldY + 1.5, b.worldZ, 18.5, 0.85);
        this.cutaway.setSelectedBuilding(id);
      }
      this.cameraCtrl.setFollowMode(false);
    }
  }

  private attachDomListeners(): void {
    window.addEventListener('resize', this.onResize);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointerdown', () => this.audio.unlock(), { once: true });
  }

  private onResize = (): void => {
    this.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    this.camera.updateProjectionMatrix();
    this.postFx.resize(window.innerWidth, window.innerHeight);
  };

  private getHoveredTile(e: PointerEvent): { gx: number; gz: number; wx: number; wz: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, hit)) return null;
    const { gx, gz } = this.grid.worldToGrid(hit.x, hit.z);
    if (!this.grid.inBounds(gx, gz)) return null;
    const p = this.grid.gridToWorld(gx, gz);
    return { gx, gz, wx: p.x, wz: p.z };
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (this.activeTool === 'inspect') {
      this.previewMesh.visible = false;
      return;
    }
    const hover = this.getHoveredTile(e);
    if (!hover) {
      this.previewMesh.visible = false;
      return;
    }
    this.previewMesh.visible = true;
    let valid = false;
    if (this.activeTool === 'road') {
      valid = this.grid.canPlaceRoad(hover.gx, hover.gz);
      this.previewMesh.scale.set(1.0, 0.08, 1.0);
      this.previewMesh.position.set(hover.wx, 0.25, hover.wz);
    } else if (this.activeTool === 'demolish') {
      const t = this.grid.getTile(hover.gx, hover.gz);
      valid = t !== null && (t.kind === 'building' || t.kind === 'road' || t.kind === 'bridge');
      this.previewMesh.scale.set(1.05, 1.6, 1.05);
      this.previewMesh.position.set(hover.wx, 3.2, hover.wz);
    } else {
      const def = BUILDING_CATALOG[this.activeTool];
      valid = this.grid.canPlaceBuilding(hover.gx, hover.gz);
      this.previewMesh.scale.set(def.footprintW / 8.5, (def.baseFloors * def.floorHeight) / 4, def.footprintD / 8.5);
      this.previewMesh.position.set(hover.wx, def.baseFloors * def.floorHeight * 0.5, hover.wz);
    }
    this.previewMat.color.setHex(valid ? (this.activeTool === 'demolish' ? 0xef4444 : 0x34d399) : 0xef4444);
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.button !== 0 || !this.cameraCtrl.wasClick(e)) return;
    this.audio.unlock();

    if (this.activeTool === 'inspect') {
      this.handleInspectClick(e);
      return;
    }

    const hover = this.getHoveredTile(e);
    if (!hover) return;

    if (this.activeTool === 'road') {
      if (this.grid.canPlaceRoad(hover.gx, hover.gz)) {
        if (this.gov.canAfford(40)) {
          this.gov.spend(40);
          this.grid.placeRoad(hover.gx, hover.gz);
          this.rebuildRoadVisuals();
          this.audio.playConstructChime();
        }
      }
      return;
    }

    if (this.activeTool === 'demolish') {
      const tile = this.grid.getTile(hover.gx, hover.gz);
      if (tile?.buildingId) {
        this.demolishBuilding(tile.buildingId);
      } else if (tile && (tile.kind === 'road' || tile.kind === 'bridge')) {
        this.grid.removeRoad(hover.gx, hover.gz);
        this.rebuildRoadVisuals();
        this.audio.playDemolitionRumble();
      }
      return;
    }

    if (this.constructBuildingInternal(hover.gx, hover.gz, this.activeTool, 1, true)) {
      this.hud.pushToast('success', 'Edificio Construido', `${BUILDING_CATALOG[this.activeTool].name} listo con interior 3D.`);
    }
  };

  private handleInspectClick(e: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.pointerNdc.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    // Priority 1: citizens, Priority 2: vehicles, Priority 3: buildings
    const citHits = this.raycaster.intersectObjects(this.citizenRenderer.group.children, true);
    for (const h of citHits) {
      const cid = h.object.userData.citizenId as string | undefined;
      if (cid) {
        this.selectedEntity = { kind: 'citizen', id: cid };
        this.cutaway.setSelectedBuilding(null);
        return;
      }
    }

    const vehHits = this.raycaster.intersectObjects(this.traffic.group.children, true);
    for (const h of vehHits) {
      const vid = h.object.userData.vehicleId as string | undefined;
      if (vid) {
        this.selectedEntity = { kind: 'vehicle', id: vid };
        this.cutaway.setSelectedBuilding(null);
        return;
      }
    }

    const bldgObjects = Array.from(this.buildingVisuals.values()).map((v) => v.root);
    const bHits = this.raycaster.intersectObjects(bldgObjects, true);
    for (const h of bHits) {
      const bid = h.object.userData.buildingId as string | undefined;
      if (bid && this.grid.buildings.has(bid)) {
        this.selectedEntity = { kind: 'building', id: bid };
        this.cutaway.setSelectedBuilding(bid);
        const meta = this.grid.buildings.get(bid);
        if (meta) {
          this.cameraCtrl.focusOn(meta.worldX, meta.worldY + 1.2, meta.worldZ, 21.5, 0.85);
        }
        return;
      }
    }

    this.selectedEntity = null;
    this.cutaway.setSelectedBuilding(null);
  }

  private handleSaveCity(): void {
    const data: CitySaveDataV1 = {
      version: 1,
      savedAt: new Date().toISOString(),
      clock: this.clock.snapshot(),
      qualityPreset: this.quality.getPresetId(),
      government: this.gov.snapshot(),
      roads: this.grid
        .getRoadTiles()
        .map((t) => ({ gx: t.gx, gz: t.gz, kind: t.kind === 'bridge' ? 'bridge' : 'road' })),
      buildings: Array.from(this.grid.buildings.values()).map((b) => ({
        id: b.id,
        typeId: b.typeId,
        gx: b.gx,
        gz: b.gz,
        rotY: b.rotY,
        level: b.level,
        daysAtLevel: b.daysAtLevel,
        constructedDay: b.constructedDay,
      })),
    };
    const ok = this.saveManager.saveToLocalStorage(data);
    this.hud.pushToast(ok ? 'success' : 'warning', 'Guardado', ok ? 'Ciudad guardada en almacenamiento local.' : 'No se pudo guardar.');
  }

  private handleLoadCity(): void {
    const data = this.saveManager.loadFromLocalStorage();
    if (!data) {
      this.hud.pushToast('warning', 'Sin Partida Guardada', 'Guarda una ciudad primero antes de cargar.');
      return;
    }
    this.clock.restore(data.clock);
    this.gov.restore(data.government);
    this.market.setFoodSubsidyDiscount(this.gov.getOrdinanceEffects().foodSubsidyFraction);
    this.quality.setPreset(data.qualityPreset);
    const p = this.quality.getPreset();
    this.atmosphere.setShadowQuality(p.shadowMapSize, p.shadowsEnabled);
    this.postFx.applyQuality(p, this.quality.getEffectiveRenderScale(), this.quality.isDofActive());

    // Clear existing buildings & roads then restore cleanly.
    for (const id of Array.from(this.buildingVisuals.keys())) {
      const vis = this.buildingVisuals.get(id);
      if (vis) {
        this.scene.remove(vis.root);
        vis.dispose();
      }
      this.grid.removeBuilding(id);
      this.slotRegistry.unregisterBlueprint(id);
      this.cutaway.unregisterBuilding(id);
      this.market.unregisterBusiness(id);
      this.physics.removeStaticBody(`bldg_floor_${id}`);
    }
    this.buildingVisuals.clear();
    for (const t of this.grid.getRoadTiles()) {
      this.grid.removeRoad(t.gx, t.gz);
    }
    for (const r of data.roads) {
      this.grid.placeRoad(r.gx, r.gz);
    }
    this.rebuildRoadVisuals();
    for (const b of data.buildings) {
      this.constructBuildingInternal(b.gx, b.gz, b.typeId, b.level, false, b.id, b.rotY);
    }
    this.hud.pushToast('success', 'Ciudad Cargada', `Restaurado Dia ${data.clock.dayCount}.`);
  }

  private buildInspectorData(): InspectorEntityData | null {
    if (!this.selectedEntity) return null;
    if (this.selectedEntity.kind === 'building') {
      const b = this.grid.buildings.get(this.selectedEntity.id);
      if (!b) return null;
      const def = BUILDING_CATALOG[b.typeId];
      const bp = this.slotRegistry.getBlueprint(b.id);
      const biz = this.market.getBusiness(b.id);
      const tile = this.grid.getTile(b.gx, b.gz);
      const occ = Math.round(this.slotRegistry.getOccupiedRatio(b.id) * 100);
      const rows = [
        { label: 'Nivel', value: `${b.level} / ${def.maxLevel}` },
        { label: 'Valor Suelo', value: `${Math.round((tile?.landValue ?? 0.5) * 100)}%` },
        { label: 'Ocupacion Interior', value: `${occ}%` },
      ];
      if (biz && (biz.category === 'market' || biz.category === 'cafe' || biz.category === 'factory')) {
        rows.push({ label: 'Stock Alimentos', value: `${biz.foodStock}/${biz.maxFoodStock}` });
        rows.push({ label: 'Stock Bienes', value: `${biz.goodsStock}/${biz.maxGoodsStock}` });
        rows.push({ label: 'Caja', value: `$${Math.round(biz.cash)}` });
      }
      return {
        kind: 'building',
        id: b.id,
        title: def.name,
        subtitle: `Plantas: ${bp?.floorCount ?? 1} · Corte arquitectonico activo`,
        rows,
        floorCount: bp?.floorCount ?? 1,
        canFollow: true,
        isFollowing: this.followEntity?.id === b.id,
      };
    }

    if (this.selectedEntity.kind === 'citizen') {
      const c = this.citizens.citizens.find((x) => x.id === this.selectedEntity?.id);
      if (!c) return null;
      return {
        kind: 'citizen',
        id: c.id,
        title: c.name,
        subtitle: `${c.occupation} · ${ACTIVITY_LABELS[c.activity]}`,
        rows: [
          { label: 'Edad', value: `${c.age} años` },
          { label: 'Saldo', value: `$${Math.round(c.balance)}` },
          { label: 'Despensa', value: `${c.pantryFood} u` },
          { label: 'Aprobacion', value: `${Math.round(c.personalApproval)}%` },
          { label: 'Ubicacion', value: c.currentBuildingId ? `Interior (P${c.currentFloorIndex})` : 'Exterior' },
        ],
        bars: [
          { label: 'Energia', pct: c.needs.energy, color: '#34d399' },
          { label: 'Hambre', pct: c.needs.hunger, color: '#f59e0b' },
          { label: 'Salud', pct: c.health, color: '#38bdf8' },
          { label: 'Social', pct: c.needs.social, color: '#a78bfa' },
        ],
        canFollow: true,
        isFollowing: this.followEntity?.id === c.id,
      };
    }

    const veh = this.traffic.getVehicleById(this.selectedEntity.id);
    if (!veh) return null;
    return {
      kind: 'vehicle',
      id: veh.id,
      title: `Vehiculo (${veh.kind})`,
      subtitle: `Rol: ${veh.role}`,
      rows: [
        { label: 'Velocidad', value: `${(veh.speed * 3.6).toFixed(1)} km/h` },
        { label: 'Estado IDM', value: veh.stoppedFor ? `Detenido (${veh.stoppedFor})` : veh.braking ? 'Frenando' : 'Circulando' },
        { label: 'Carga', value: veh.role === 'delivery' ? `${veh.cargoAmount} u` : 'N/A' },
        { label: 'Suspension', value: `${((veh.physicsBody?.getAverageCompression() ?? 0) * 100).toFixed(1)} cm` },
      ],
      canFollow: true,
      isFollowing: this.followEntity?.id === veh.id,
    };
  }

  public start(): void {
    this.lastFrameMs = performance.now();
    const tick = (nowMs: number): void => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      const rawDt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;
      this.smoothedFps += (1 / rawDt - this.smoothedFps) * 0.08;
      this.step(rawDt);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private step(rawDt: number): void {
    const timeStep = this.clock.advanceFrame(rawDt);
    const realTime = this.clock.getRealElapsedSeconds();
    const timeInfo = this.clock.getTimeInfo();
    const night = this.clock.getNightFactor();
    const preset = this.quality.getPreset();

    // Global animated wind field (trees, shrubs, market awnings, City Hall flag).
    updateGlobalWindUniforms(realTime, 0.24);

    // Physics fixed-step integration.
    for (let s = 0; s < timeStep.physicsSteps; s += 1) {
      this.physics.step(this.clock.getFixedDt());
    }

    // Active Follow Camera target (citizen or vehicle).
    let followTarget: { x: number; y: number; z: number; isIndoors: boolean } | null = null;
    if (this.followEntity?.kind === 'citizen') {
      const c = this.citizens.citizens.find((x) => x.id === this.followEntity?.id);
      if (c) {
        followTarget = { x: c.x, y: c.y, z: c.z, isIndoors: c.currentBuildingId !== null };
        this.cutaway.setFollowedCitizenBuilding(c.currentBuildingId, c.currentFloorIndex);
      }
    } else if (this.followEntity?.kind === 'vehicle') {
      const v = this.traffic.getVehicleById(this.followEntity.id);
      if (v) {
        followTarget = { x: v.x, y: 0.5, z: v.z, isIndoors: false };
      }
    } else {
      this.cutaway.setFollowedCitizenBuilding(null);
    }

    this.cameraCtrl.update(rawDt, followTarget);

    // Simulation updates when unpaused.
    if (timeStep.simDeltaMinutes > 0) {
      // Production in factories and offices.
      for (const biz of this.market.businesses.values()) {
        const workers = this.citizens.getWorkerCountInBuilding(biz.buildingId);
        stepBusinessProduction(biz, timeStep.simDeltaMinutes, workers);
      }

      // Autonomous 24h citizen AI, pathfinding, salaries, groceries, and protests.
      this.citizens.update(
        rawDt * this.clock.getSpeed(),
        timeStep.simDeltaMinutes,
        timeInfo.hourFloat,
        this.clock.getDayNumber(),
        this.politics.approval,
        Math.min(1.8, 0.75 + this.clock.getSpeed() * 0.25),
      );

      // Traffic IDM + 4-wheel suspension + crosswalk yielding.
      this.traffic.update(
        rawDt * Math.min(2.2, this.clock.getSpeed()),
        realTime,
        night,
        this.citizens.getPedestrianHazards(),
      );

      // Periodically dispatch real cargo delivery trucks factory -> market.
      this.logisticsTimer -= rawDt * this.clock.getSpeed();
      if (this.logisticsTimer <= 0) {
        this.logisticsTimer = 7.5;
        const order = this.market.findPendingRestockOrder();
        if (order) {
          const fMeta = this.grid.buildings.get(order.factoryId);
          const mMeta = this.grid.buildings.get(order.marketId);
          if (fMeta && mMeta && this.market.beginTruckShipment(order.factoryId, order.marketId, order.good, order.quantity)) {
            this.traffic.dispatchCargoTruck(fMeta.worldX, fMeta.worldZ, mMeta.worldX, mMeta.worldZ, fMeta.id, mMeta.id, order.good, order.quantity);
          }
        }
      }

      // Public services & emergency vehicles.
      this.services.update(rawDt * this.clock.getSpeed(), this.grid, (req) => {
        this.traffic.dispatchEmergency(req.vehicleKind, req.stationX, req.stationZ, req.targetX, req.targetZ, req.emergencyId);
      });

      // Dynamic market prices updated hourly.
      const hourIdx = Math.floor(timeInfo.hourFloat);
      if (hourIdx !== this.lastPriceHour) {
        this.lastPriceHour = hourIdx;
        this.market.updateDynamicPrices(this.citizens.citizens.length, timeStep.crossedDay || hourIdx % 4 === 0);
      }

      // Politics, approval aggregation, protests, and elections.
      const ordEffects = this.gov.getOrdinanceEffects();
      this.politics.update(this.citizens.citizens, ordEffects.approvalBonus, ordEffects.safetyBonus, this.clock.getDayNumber());

      // Daily fiscal closing & building level evolution.
      if (timeStep.crossedDay) {
        this.gov.closeFiscalDay(this.grid, this.citizens.citizens.length);
        this.market.closeDay();
        this.evaluateCityEvolutions();
      }
    }

    // Physical demolition debris updates & instanced sync.
    this.demolition.update(rawDt);
    const chunks = this.demolition.getChunks();
    this.debrisInstanced.count = Math.min(chunks.length, 140);
    for (let i = 0; i < this.debrisInstanced.count; i += 1) {
      const ch = chunks[i];
      if (!ch) continue;
      const t = ch.body.translation();
      const r = ch.body.rotation();
      this.debrisDummy.position.set(t.x, t.y, t.z);
      this.debrisDummy.quaternion.set(r.x, r.y, r.z, r.w);
      this.debrisDummy.scale.set(ch.halfX * 2 * ch.scale, ch.halfY * 2 * ch.scale, ch.halfZ * 2 * ch.scale);
      this.debrisDummy.updateMatrix();
      this.debrisInstanced.setMatrixAt(i, this.debrisDummy.matrix);
      this.debrisColor.setHex(ch.color);
      this.debrisInstanced.setColorAt(i, this.debrisColor);
    }
    this.debrisInstanced.instanceMatrix.needsUpdate = true;
    if (this.debrisInstanced.instanceColor) this.debrisInstanced.instanceColor.needsUpdate = true;
    this.streetProps.syncMeshes();

    // Update sky, sun, PCF shadows, fog, and PMREM reflections.
    this.atmosphere.update(this.clock, this.scene, this.cameraCtrl.target, realTime);

    // Update shimmering river WaterShader uniforms.
    if (this.waterMaterial) {
      const wu = this.waterMaterial.uniforms;
      if (wu.uTime) wu.uTime.value = realTime;
      if (wu.uSunDir) (wu.uSunDir.value as THREE.Vector3).copy(this.atmosphere.getSunDirection());
      if (wu.uSunColor) (wu.uSunColor.value as THREE.Color).copy(this.atmosphere.sunColor);
      if (wu.uSkyHorizon) (wu.uSkyHorizon.value as THREE.Color).copy(this.atmosphere.skyHorizon);
      if (wu.uSkyZenith) (wu.uSkyZenith.value as THREE.Color).copy(this.atmosphere.skyZenith);
      if (wu.uNightFactor) wu.uNightFactor.value = night;
      if (wu.uFogColor) (wu.uFogColor.value as THREE.Color).copy(this.atmosphere.fog.color);
      if (wu.uFogDensity) wu.uFogDensity.value = this.atmosphere.fog.density;
    }

    // Update volumetric smoke/dust shader system.
    this.smoke.update(rawDt, realTime, preset.smokeDensity, this.atmosphere.sunColor, night);

    // Update traffic signal HDR lamp glows.
    for (const sv of this.signalVisuals) {
      const sig = this.roadNetwork.intersections.get(sv.intersectionId);
      if (!sig) continue;
      sv.nsRedMat.emissiveIntensity = sig.nsPhase === 'red' ? 2.4 : 0.08;
      sv.nsYellowMat.emissiveIntensity = sig.nsPhase === 'yellow' ? 2.4 : 0.08;
      sv.nsGreenMat.emissiveIntensity = sig.nsPhase === 'green' ? 2.4 : 0.08;
      sv.ewRedMat.emissiveIntensity = sig.ewPhase === 'red' ? 2.4 : 0.08;
      sv.ewYellowMat.emissiveIntensity = sig.ewPhase === 'yellow' ? 2.4 : 0.08;
      sv.ewGreenMat.emissiveIntensity = sig.ewPhase === 'green' ? 2.4 : 0.08;
    }

    // Update Cutaway shader states across all buildings + interior vs parallax LOD.
    const cutawayStates = this.cutaway.update(
      rawDt,
      this.cameraCtrl.target.x,
      this.cameraCtrl.target.z,
      this.cameraCtrl.getDistance(),
    );
    let cutawayLightTarget: { x: number; y: number; z: number; active: boolean } | null = null;
    for (const [id, vis] of this.buildingVisuals.entries()) {
      const meta = this.grid.buildings.get(id);
      if (!meta) continue;
      const dist = this.camera.position.distanceTo(vis.root.position);
      const cutState = cutawayStates.get(id);
      if (cutState?.active && (!cutawayLightTarget || id === this.cutaway.getSelectedBuildingId())) {
        cutawayLightTarget = { x: meta.worldX, y: meta.worldY + 1.0, z: meta.worldZ, active: true };
      }
      updateBuildingVisual(
        vis,
        cutState,
        dist,
        preset.realInteriorRadius,
        preset.parallaxRadius,
        night,
        this.slotRegistry.getOccupiedRatio(id),
        this.market.getStockRatioForBuilding(id),
        realTime,
      );
    }

    this.lighting.update(night, this.cameraCtrl.target, cutawayLightTarget);

    // Update Hybrid IK Citizens with real Rapier3D ground/floor raycasts!
    this.citizenRenderer.beginFrame();
    for (const c of this.citizens.citizens) {
      const distToCam = this.camera.position.distanceTo(new THREE.Vector3(c.x, c.y, c.z));
      const isFollowed = this.followEntity?.id === c.id;
      const fwdX = Math.sin(c.yaw) * 0.14;
      const fwdZ = Math.cos(c.yaw) * 0.14;
      const rayL = this.physics.raycastGround(c.x - fwdZ * 0.8, c.y + 0.9, c.z + fwdX * 0.8, 2.0);
      const rayR = this.physics.raycastGround(c.x + fwdZ * 0.8, c.y + 0.9, c.z - fwdX * 0.8, 2.0);

      this.citizenRenderer.updateCitizenVisual(
        c.id,
        {
          x: c.x,
          y: c.y,
          z: c.z,
          yaw: c.yaw,
          speed: c.speed,
          movedDist: c.speed * rawDt * Math.min(1.5, this.clock.getSpeed()),
          posture: c.posture,
          carryingBag: c.carryingBag,
          protesting: c.protesting,
          leftFootGroundY: rayL.hit ? rayL.y : c.y,
          rightFootGroundY: rayR.hit ? rayR.y : c.y,
          lookAtTarget: c.lookAtTarget,
          dt: rawDt,
          elapsedTime: realTime,
        },
        distToCam,
        preset.ikLod0Radius,
        preset.ikLod1Radius,
        isFollowed,
      );
    }
    this.citizenRenderer.finalizeFrame();

    // Adaptive audio acoustics when zooming into interiors.
    this.audio.updateAcoustics(
      this.cameraCtrl.getIsIndoorsFocus(followTarget),
      this.traffic.vehicles.length,
      night,
    );

    // Render HDR post-processing pipeline!
    this.postFx.updateTimeGrading(
      this.atmosphere.getSunDirection().y,
      night,
      this.quality.isDofActive(),
      this.cameraCtrl.getDistance(),
    );
    this.postFx.render();

    // Throttled HUD updates (~8 Hz).
    this.hudRefreshTimer += rawDt;
    if (this.hudRefreshTimer >= 0.12) {
      this.hudRefreshTimer = 0;
      this.hud.refresh({
        treasury: this.gov.treasury,
        dailyBalance: this.gov.dailyLastBalance,
        population: this.citizens.citizens.length,
        approval: this.politics.approval,
        timeInfo,
        speed: this.clock.getSpeed(),
        inspector: this.buildInspectorData(),
        floorSelection: this.cutaway.getFloorSelection(),
        economy: this.market.snapshot(),
        politics: this.politics.snapshot(),
        fps: this.smoothedFps,
        muted: this.audio.isMuted(),
      });
    }
  }

  private evaluateCityEvolutions(): void {
    const empRate = this.citizens.getEmploymentRate();
    for (const b of Array.from(this.grid.buildings.values())) {
      b.daysAtLevel += 1;
      const tile = this.grid.getTile(b.gx, b.gz);
      if (!tile) continue;
      const cov = (tile.healthCoverage + tile.policeCoverage + tile.fireCoverage + tile.parkCoverage) * 0.25;
      const dec = evaluateBuildingEvolution({
        typeId: b.typeId,
        currentLevel: b.level,
        landValue: tile.landValue,
        serviceCoverage: cov,
        hasPower: tile.hasPower,
        hasWater: tile.hasWater,
        employmentRate: empRate,
        approval: this.politics.approval,
        occupancyRatio: 0.75,
        pollution: tile.pollution,
        daysAtLevel: b.daysAtLevel,
      });
      if (dec.shouldUpgrade) {
        const oldLvl = b.level;
        b.level = dec.nextLevel;
        b.daysAtLevel = 0;
        const vis = this.buildingVisuals.get(b.id);
        if (vis) {
          this.scene.remove(vis.root);
          vis.dispose();
        }
        const bp = buildInteriorBlueprint(b.id, b.typeId, b.level);
        this.slotRegistry.registerBlueprint(bp);
        const rebuilt = buildBuildingVisual(bp, this.materials, b.worldX, b.worldY, b.worldZ, b.rotY, b.gx * 97 + b.gz * 389 + b.level * 13);
        rebuilt.root.traverse((o) => {
          o.userData.buildingId = b.id;
        });
        this.scene.add(rebuilt.root);
        this.buildingVisuals.set(b.id, rebuilt);
        this.cutaway.registerBuilding({
          buildingId: b.id,
          baseY: b.worldY,
          floorCount: bp.floorCount,
          floorHeight: bp.floorHeight,
          worldX: b.worldX,
          worldZ: b.worldZ,
        });
        this.citizens.populateForBuildings(48);
        this.hud.pushToast('success', 'Evolucion Urbana', `${BUILDING_CATALOG[b.typeId].name} subio a Nivel ${b.level}.`);
        this.eventBus.emit('building:evolved', { buildingId: b.id, typeId: b.typeId, oldLevel: oldLvl, newLevel: b.level });
      }
    }
  }

  private exposeDebugHandle(): void {
    (window as unknown as Record<string, unknown>).__METROPOLIS_DEBUG__ = {
      getStats: () => ({
        fps: Math.round(this.smoothedFps),
        buildings: this.grid.buildings.size,
        citizens: this.citizens.citizens.length,
        vehicles: this.traffic.vehicles.length,
        trucks: this.traffic.getActiveTruckCount(),
        debrisActive: this.demolition.getActiveCount(),
        treasury: Math.round(this.gov.treasury),
        approval: Math.round(this.politics.approval),
        foodPrice: this.market.prices.food,
        marketFoodStock: this.market.getTotalMarketStock('food'),
        preset: this.quality.getPresetId(),
        hour: this.clock.getHourFloat().toFixed(2),
        webgl2: this.renderer.capabilities.isWebGL2,
        selectedBuilding: this.cutaway.getSelectedBuildingId(),
        sampleCitizen: ((): Partial<CitizenProfile> | null => {
          const c = this.citizens.citizens[0];
          return c ? { id: c.id, name: c.name, activity: c.activity, x: c.x, y: c.y, z: c.z } : null;
        })(),
      }),
      focusMarketCutaway: () => {
        const m = this.grid.getBuildingsByType('market')[0];
        if (m) {
          this.selectedEntity = { kind: 'building', id: m.id };
          this.cutaway.setSelectedBuilding(m.id);
          this.cutaway.setFloorSelection(0);
          this.cameraCtrl.focusOn(m.worldX, m.worldY + 1.0, m.worldZ, 16.5, 0.88);
        }
      },
      focusCityHall: () => {
        const h = this.grid.getBuildingsByType('city_hall')[0];
        if (h) {
          this.selectedEntity = { kind: 'building', id: h.id };
          this.cutaway.setSelectedBuilding(h.id);
          this.cameraCtrl.focusOn(h.worldX, h.worldY + 1.2, h.worldZ, 20.0, 0.84);
        }
      },
      setHour: (h: number) => this.clock.setTimeOfDay(h),
      setPreset: (id: QualityPresetId) => {
        this.quality.setPreset(id);
        const p = this.quality.getPreset();
        this.atmosphere.setShadowQuality(p.shadowMapSize, p.shadowsEnabled);
        this.postFx.applyQuality(p, this.quality.getEffectiveRenderScale(), this.quality.isDofActive());
      },
      overview: () => {
        this.selectedEntity = null;
        this.followEntity = null;
        this.cameraCtrl.setFollowMode(false);
        this.cutaway.setSelectedBuilding(null);
        this.cameraCtrl.focusOn(-4, 0.5, 2, 68, 0.62);
      },
    };
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.cameraCtrl.dispose();
    this.postFx.dispose();
    this.atmosphere.dispose();
    this.materials.dispose();
    this.lighting.dispose();
    this.smoke.dispose();
    this.citizenRenderer.dispose();
    this.traffic.dispose();
    this.streetProps.dispose();
    this.physics.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }
}

async function bootstrap(): Promise<void> {
  const bar = document.getElementById('loading-bar-fill');
  const status = document.getElementById('loading-status');
  const overlay = document.getElementById('loading-overlay');
  const canvas = document.getElementById('city-canvas') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('Missing #city-canvas');

  const setProgress = (pct: number, text: string): void => {
    if (bar) bar.style.width = `${pct}%`;
    if (status) status.textContent = text;
  };

  try {
    setProgress(28, 'Generando relieve y cauce fluvial...');
    const terrain = new TerrainGenerator();

    setProgress(52, 'Inicializando motor fisico Rapier3D (WASM)...');
    const physics = await PhysicsWorld.create(terrain);

    setProgress(78, 'Construyendo arquitectura PBR, interiores 3D y shaders GLSL...');
    const app = new MetropolisAliveApp(canvas, physics, terrain);

    setProgress(100, 'Metropolis viva lista.');
    app.start();
    window.setTimeout(() => overlay?.classList.add('hidden'), 320);
  } catch (err) {
    console.error('Error al iniciar METROPOLIS ALIVE:', err);
    if (status) status.textContent = 'Error al inicializar WebGL2 o Rapier3D.';
  }
}

void bootstrap();
