import { BUILDABLE_LIST, BUILDING_CATALOG, BuildingTypeId } from '../city/BuildingCatalog';
import { CutawayFloorSelection } from '../city/ArchitecturalCutaway';
import { SimulationSpeed, TimeOfDayInfo } from '../core/Clock';
import { QualityConfig } from '../core/QualityConfig';
import { EconomySnapshot } from '../economy/MarketEngine';
import { GovernmentSystem } from '../government/GovernmentSystem';
import { PoliticsSnapshot } from '../government/PoliticsAndApproval';
import {
  ActivePanelId,
  DataOverlayMode,
  PanelCallbacks,
  renderActivePanel,
} from './EconomyGovPanels';

export type BuildToolId = 'inspect' | 'road' | 'demolish' | BuildingTypeId;

export interface InspectorEntityData {
  kind: 'building' | 'citizen' | 'vehicle';
  id: string;
  title: string;
  subtitle: string;
  rows: Array<{ label: string; value: string }>;
  bars?: Array<{ label: string; pct: number; color: string }>;
  floorCount?: number;
  canFollow?: boolean;
  isFollowing?: boolean;
}

export interface HudUpdateData {
  treasury: number;
  dailyBalance: number;
  population: number;
  approval: number;
  timeInfo: TimeOfDayInfo;
  speed: SimulationSpeed;
  inspector: InspectorEntityData | null;
  floorSelection: CutawayFloorSelection;
  economy: EconomySnapshot;
  politics: PoliticsSnapshot;
  fps: number;
  muted: boolean;
}

export interface HudCallbacks extends PanelCallbacks {
  onSpeedChange: (speed: SimulationSpeed) => void;
  onToolSelect: (tool: BuildToolId) => void;
  onFloorSelect: (mode: CutawayFloorSelection) => void;
  onFollowToggle: (entityKind: 'citizen' | 'vehicle' | 'building', entityId: string) => void;
  onCloseInspector: () => void;
  onToggleMute: () => void;
  onSave: () => void;
  onLoad: () => void;
}

const SVG_ATTR = 'width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

function toolIconSvg(tool: BuildToolId): string {
  switch (tool) {
    case 'inspect':
      return `<svg ${SVG_ATTR}><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`;
    case 'road':
      return `<svg ${SVG_ATTR}><path d="M5 20 8 4M19 20l-3-16M12 6v2M12 11v2M12 16v2"/></svg>`;
    case 'demolish':
      return `<svg ${SVG_ATTR}><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>`;
    case 'house':
      return `<svg ${SVG_ATTR}><path d="m3 11 9-7 9 7"/><path d="M5 10v10h14V10"/></svg>`;
    case 'apartment':
      return `<svg ${SVG_ATTR}><rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2"/></svg>`;
    case 'market':
      return `<svg ${SVG_ATTR}><path d="M3 9h18l-1-5H4L3 9Z"/><path d="M5 9v11h14V9"/></svg>`;
    case 'cafe':
      return `<svg ${SVG_ATTR}><path d="M17 8h1a4 4 0 0 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/></svg>`;
    case 'office':
      return `<svg ${SVG_ATTR}><rect x="4" y="4" width="10" height="16"/><path d="M14 9h6v11h-6"/></svg>`;
    case 'factory':
      return `<svg ${SVG_ATTR}><path d="M3 20V10l6 4v-4l6 4V6h6v14H3Z"/></svg>`;
    case 'clinic':
      return `<svg ${SVG_ATTR}><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 8v8M8 12h8"/></svg>`;
    case 'police':
      return `<svg ${SVG_ATTR}><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z"/></svg>`;
    case 'fire_station':
      return `<svg ${SVG_ATTR}><path d="M12 3c2 4 6 6 6 11a6 6 0 1 1-12 0c0-3 1.5-5 3-7 0 2 1 3 2 3 0-3 1-5 1-7Z"/></svg>`;
    case 'power_plant':
      return `<svg ${SVG_ATTR}><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/></svg>`;
    case 'water_tower':
      return `<svg ${SVG_ATTR}><path d="M12 3s6 6.5 6 11a6 6 0 1 1-12 0c0-4.5 6-11 6-11Z"/></svg>`;
    case 'park':
      return `<svg ${SVG_ATTR}><circle cx="12" cy="9" r="5"/><path d="M12 14v7M9 21h6"/></svg>`;
    case 'city_hall':
      return `<svg ${SVG_ATTR}><path d="m3 9 9-5 9 5H3Z"/><path d="M5 9v10M9 9v10M15 9v10M19 9v10M3 20h18"/></svg>`;
  }
}

export class HudController {
  private readonly root: HTMLElement;
  private readonly gov: GovernmentSystem;
  private readonly quality: QualityConfig;
  private readonly callbacks: HudCallbacks;

  private activeTool: BuildToolId = 'inspect';
  private activePanel: ActivePanelId = 'none';
  private overlayMode: DataOverlayMode = 'none';
  private lastInspectorKey = '';
  private lastFloorKey = '';
  private lastDrawerKey = '';

  private readonly treasuryEl: HTMLElement;
  private readonly balanceEl: HTMLElement;
  private readonly popEl: HTMLElement;
  private readonly approvalEl: HTMLElement;
  private readonly clockEl: HTMLElement;
  private readonly dateEl: HTMLElement;
  private readonly drawerEl: HTMLElement;
  private readonly inspectorEl: HTMLElement;
  private readonly floorSelectorEl: HTMLElement;
  private readonly toastStackEl: HTMLElement;

  public constructor(
    root: HTMLElement,
    gov: GovernmentSystem,
    quality: QualityConfig,
    callbacks: HudCallbacks,
  ) {
    this.root = root;
    this.gov = gov;
    this.quality = quality;
    this.callbacks = callbacks;

    this.root.innerHTML = `
      <div class="top-bar">
        <div class="glass-panel top-group" aria-label="Indicadores de la ciudad">
          <div class="stat-chip">
            <svg ${SVG_ATTR}><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg>
            <div class="stat-meta">
              <span class="stat-label">Tesoreria</span>
              <span class="stat-value tabular" id="hud-treasury">$14,500</span>
            </div>
          </div>
          <div class="stat-chip">
            <svg ${SVG_ATTR}><path d="m3 17 6-6 4 4 8-8"/></svg>
            <div class="stat-meta">
              <span class="stat-label">Balance</span>
              <span class="stat-value tabular" id="hud-balance">+$0/d</span>
            </div>
          </div>
          <div class="stat-chip">
            <svg ${SVG_ATTR}><circle cx="9" cy="8" r="3"/><path d="M3 19a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 19a4 4 0 0 1 5-3.5"/></svg>
            <div class="stat-meta">
              <span class="stat-label">Poblacion</span>
              <span class="stat-value tabular" id="hud-pop">0</span>
            </div>
          </div>
          <div class="stat-chip">
            <svg ${SVG_ATTR}><path d="M12 21c5-4 8-8 8-12a4.5 4.5 0 0 0-8-2.8A4.5 4.5 0 0 0 4 9c0 4 3 8 8 12Z"/></svg>
            <div class="stat-meta">
              <span class="stat-label">Aprobacion</span>
              <span class="stat-value tabular positive" id="hud-approval">72%</span>
            </div>
          </div>
        </div>

        <div class="glass-panel top-group" aria-label="Control de tiempo y paneles">
          <div class="speed-cluster">
            <button class="icon-btn" data-speed="0" title="Pausar">||</button>
            <button class="icon-btn active" data-speed="1" title="Velocidad 1x">1x</button>
            <button class="icon-btn" data-speed="2" title="Velocidad 2x">2x</button>
            <button class="icon-btn" data-speed="4" title="Velocidad 4x">4x</button>
          </div>
          <div class="stat-chip" style="padding:2px 8px;">
            <div class="stat-meta">
              <span class="stat-value tabular" id="hud-clock">08:15</span>
              <span class="stat-label" id="hud-date">Dia 1</span>
            </div>
          </div>
          <button class="icon-btn" data-panel="government" title="Gobierno y Politica">Gobierno</button>
          <button class="icon-btn" data-panel="market" title="Mercado y Economia">Mercado</button>
          <button class="icon-btn" data-panel="graphics" title="Graficos AAA">Graficos</button>
          <button class="icon-btn" data-panel="layers" title="Capas de Datos">Capas</button>
          <button class="icon-btn" id="hud-audio-btn" title="Audio Procedural" aria-label="Alternar audio">
            <svg ${SVG_ATTR}><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>
          </button>
          <button class="icon-btn" id="hud-save-btn" title="Guardar ciudad" aria-label="Guardar ciudad">
            <svg ${SVG_ATTR}><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8"/></svg>
          </button>
          <button class="icon-btn" id="hud-load-btn" title="Cargar ciudad" aria-label="Cargar ciudad">
            <svg ${SVG_ATTR}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>
          </button>
        </div>
      </div>

      <div id="hud-drawer" class="glass-panel side-drawer" style="display:none;"></div>
      <div id="hud-floor-selector" class="glass-panel floor-selector" style="display:none;"></div>
      <div id="hud-inspector" class="glass-panel inspector-card" style="display:none;"></div>
      <div id="hud-toasts" class="toast-stack" aria-live="polite"></div>

      <div class="glass-panel bottom-dock" id="hud-dock" aria-label="Herramientas de construccion"></div>
    `;

    this.treasuryEl = this.requireEl('#hud-treasury');
    this.balanceEl = this.requireEl('#hud-balance');
    this.popEl = this.requireEl('#hud-pop');
    this.approvalEl = this.requireEl('#hud-approval');
    this.clockEl = this.requireEl('#hud-clock');
    this.dateEl = this.requireEl('#hud-date');
    this.drawerEl = this.requireEl('#hud-drawer');
    this.inspectorEl = this.requireEl('#hud-inspector');
    this.floorSelectorEl = this.requireEl('#hud-floor-selector');
    this.toastStackEl = this.requireEl('#hud-toasts');

    this.buildDock();
    this.bindTopControls();
  }

  private requireEl(sel: string): HTMLElement {
    const el = this.root.querySelector(sel) as HTMLElement | null;
    if (!el) throw new Error(`Missing HUD element: ${sel}`);
    return el;
  }

  private buildDock(): void {
    const dock = this.requireEl('#hud-dock');
    const items: Array<{ id: BuildToolId; label: string; cost: string; danger?: boolean; sepAfter?: boolean }> = [
      { id: 'inspect', label: 'Inspeccion', cost: 'Clic' },
      { id: 'road', label: 'Calle', cost: '$40', sepAfter: true },
      ...BUILDABLE_LIST.map((id) => ({
        id: id as BuildToolId,
        label: BUILDING_CATALOG[id].shortLabel,
        cost: `$${BUILDING_CATALOG[id].cost}`,
      })),
      { id: 'demolish', label: 'Demoler', cost: 'Fisica', danger: true },
    ];

    dock.innerHTML = items
      .map((it) => {
        const cls = ['dock-btn', it.danger ? 'danger' : '', this.activeTool === it.id ? 'active' : ''].join(' ').trim();
        const btn = `
          <button class="${cls}" data-tool="${it.id}" title="${it.label}">
            ${toolIconSvg(it.id)}
            <span>${it.label}</span>
            <span class="dock-cost tabular">${it.cost}</span>
          </button>
        `;
        return it.sepAfter ? `${btn}<div class="dock-divider"></div>` : btn;
      })
      .join('');

    dock.querySelectorAll('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = btn.getAttribute('data-tool') as BuildToolId | null;
        if (!t) return;
        this.setActiveTool(t);
        this.callbacks.onToolSelect(t);
      });
    });
  }

  public setActiveTool(tool: BuildToolId): void {
    this.activeTool = tool;
    this.root.querySelectorAll('[data-tool]').forEach((el) => {
      el.classList.toggle('active', el.getAttribute('data-tool') === tool);
    });
  }

  private bindTopControls(): void {
    this.root.querySelectorAll('[data-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = Number(btn.getAttribute('data-speed')) as SimulationSpeed;
        this.callbacks.onSpeedChange(s);
        this.root.querySelectorAll('[data-speed]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    this.root.querySelectorAll('[data-panel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = btn.getAttribute('data-panel') as ActivePanelId;
        this.activePanel = this.activePanel === p ? 'none' : p;
        this.lastDrawerKey = '';
        this.root.querySelectorAll('[data-panel]').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-panel') === this.activePanel);
        });
      });
    });

    this.root.querySelector('#hud-audio-btn')?.addEventListener('click', this.callbacks.onToggleMute);
    this.root.querySelector('#hud-save-btn')?.addEventListener('click', this.callbacks.onSave);
    this.root.querySelector('#hud-load-btn')?.addEventListener('click', this.callbacks.onLoad);
  }

  public setOverlayMode(mode: DataOverlayMode): void {
    this.overlayMode = mode;
    this.lastDrawerKey = '';
  }

  public pushToast(level: 'info' | 'warning' | 'alert' | 'success', title: string, message: string): void {
    const el = document.createElement('div');
    el.className = `toast ${level}`;
    el.innerHTML = `<div class="toast-title">${title}</div><div>${message}</div>`;
    this.toastStackEl.prepend(el);
    while (this.toastStackEl.children.length > 4) {
      this.toastStackEl.lastChild?.remove();
    }
    window.setTimeout(() => el.remove(), 5200);
  }

  public refresh(data: HudUpdateData): void {
    this.treasuryEl.textContent = `$${Math.round(data.treasury).toLocaleString()}`;
    const bal = Math.round(data.dailyBalance);
    this.balanceEl.textContent = `${bal >= 0 ? '+' : ''}$${bal.toLocaleString()}/d`;
    this.balanceEl.className = `stat-value tabular ${bal >= 0 ? 'positive' : 'negative'}`;
    this.popEl.textContent = String(data.population);
    const app = Math.round(data.approval);
    this.approvalEl.textContent = `${app}%`;
    this.approvalEl.className = `stat-value tabular ${app >= 58 ? 'positive' : app >= 42 ? 'warning' : 'negative'}`;
    this.clockEl.textContent = data.timeInfo.formattedTime;
    this.dateEl.textContent = data.timeInfo.formattedDate;

    const audioBtn = this.root.querySelector('#hud-audio-btn');
    audioBtn?.classList.toggle('warn-active', data.muted);

    // Sync active drawer only when state signature changes so sliders stay fluid.
    const drawerKey = `${this.activePanel}:${Math.round(data.economy.prices.food * 10)}:${data.economy.totalMarketFood}:${data.politics.protestParticipants}:${Math.round(data.politics.approval)}:${this.overlayMode}:${this.quality.getPresetId()}:${this.quality.isDofActive()}:${Math.round(data.fps / 4)}:${Array.from(this.gov.activeOrdinances).join(',')}`;
    if (drawerKey !== this.lastDrawerKey) {
      this.lastDrawerKey = drawerKey;
      if (this.activePanel === 'none') {
        this.drawerEl.style.display = 'none';
      } else {
        // Keep range inputs from losing drag focus while sliding.
        const isDraggingSlider = document.activeElement?.tagName === 'INPUT';
        if (!isDraggingSlider) {
          renderActivePanel(
            this.activePanel,
            this.drawerEl,
            this.gov,
            data.economy,
            data.politics,
            this.quality,
            this.overlayMode,
            data.fps,
            {
              ...this.callbacks,
              onClose: () => {
                this.activePanel = 'none';
                this.lastDrawerKey = '';
                this.root.querySelectorAll('[data-panel]').forEach((b) => b.classList.remove('active'));
                this.drawerEl.style.display = 'none';
              },
              onOverlayChange: (m) => {
                this.overlayMode = m;
                this.lastDrawerKey = '';
                this.callbacks.onOverlayChange(m);
              },
            },
          );
        }
      }
    }

    // Update Cutaway floor selector pill when inspecting a building.
    if (data.inspector?.kind === 'building' && (data.inspector.floorCount ?? 0) >= 1) {
      const floorKey = `${data.inspector.id}:${data.inspector.floorCount}:${data.floorSelection}`;
      if (floorKey !== this.lastFloorKey) {
        this.lastFloorKey = floorKey;
        const fc = data.inspector.floorCount ?? 1;
        const options: Array<{ mode: CutawayFloorSelection; label: string }> = [
          { mode: 'auto', label: 'Auto' },
          { mode: 0, label: 'PB' },
        ];
        if (fc >= 2) options.push({ mode: 1, label: 'P1' });
        if (fc >= 3) options.push({ mode: 2, label: 'P2' });
        options.push({ mode: 'full', label: 'Completo' });

        this.floorSelectorEl.style.display = 'flex';
        this.floorSelectorEl.innerHTML =
          `<span class="floor-selector-label">Corte</span>` +
          options
            .map(
              (o) =>
                `<button class="icon-btn ${data.floorSelection === o.mode ? 'active' : ''}" data-floor="${o.mode}">${o.label}</button>`,
            )
            .join('');
        this.floorSelectorEl.querySelectorAll('[data-floor]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const raw = btn.getAttribute('data-floor');
            const mode: CutawayFloorSelection =
              raw === 'auto' || raw === 'full' ? raw : (Number(raw) as 0 | 1 | 2);
            this.callbacks.onFloorSelect(mode);
          });
        });
      }
    } else if (this.lastFloorKey !== '') {
      this.lastFloorKey = '';
      this.floorSelectorEl.style.display = 'none';
    }

    // Update Live Inspector card.
    if (!data.inspector) {
      if (this.lastInspectorKey !== '') {
        this.lastInspectorKey = '';
        this.inspectorEl.style.display = 'none';
      }
      return;
    }

    const ins = data.inspector;
    const insKey = `${ins.id}:${ins.subtitle}:${ins.isFollowing}:${ins.rows.map((r) => r.value).join('|')}`;
    if (insKey !== this.lastInspectorKey) {
      this.lastInspectorKey = insKey;
      this.inspectorEl.style.display = 'flex';
      const rowsHtml = ins.rows
        .map(
          (r) =>
            `<div class="inspector-row"><span class="inspector-key">${r.label}</span><span class="inspector-val tabular">${r.value}</span></div>`,
        )
        .join('');
      const barsHtml = (ins.bars ?? [])
        .map(
          (b) => `
          <div class="inspector-row">
            <span class="inspector-key">${b.label}</span>
            <div style="display:flex; align-items:center; gap:6px;">
              <div class="need-bar-track"><div class="need-bar-fill" style="width:${Math.round(Math.max(0, Math.min(100, b.pct)))}%; background:${b.color};"></div></div>
              <span class="tabular" style="font-size:10px; width:26px; text-align:right;">${Math.round(b.pct)}</span>
            </div>
          </div>`,
        )
        .join('');

      this.inspectorEl.innerHTML = `
        <div class="inspector-header">
          <div>
            <div class="inspector-title">${ins.title}</div>
            <div class="inspector-subtitle">${ins.subtitle}</div>
          </div>
          <button class="icon-btn" id="ins-close-btn" aria-label="Cerrar inspector">
            <svg ${SVG_ATTR}><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div class="inspector-rows">${rowsHtml}${barsHtml}</div>
        ${ins.canFollow ? `<button class="action-btn" id="ins-follow-btn">${ins.isFollowing ? 'Dejar de Seguir' : 'Seguir con Camara'}</button>` : ''}
      `;

      this.inspectorEl.querySelector('#ins-close-btn')?.addEventListener('click', this.callbacks.onCloseInspector);
      this.inspectorEl.querySelector('#ins-follow-btn')?.addEventListener('click', () => {
        this.callbacks.onFollowToggle(ins.kind, ins.id);
      });
    }
  }
}
