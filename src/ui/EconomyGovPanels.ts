import { EconomySnapshot } from '../economy/MarketEngine';
import { GovernmentSystem, TaxRates } from '../government/GovernmentSystem';
import { ORDINANCE_CATALOG, ORDINANCE_LIST, OrdinanceId } from '../government/Ordinances';
import { PoliticsSnapshot } from '../government/PoliticsAndApproval';
import { QUALITY_PRESET_ORDER, QUALITY_PRESETS, QualityConfig, QualityPresetId } from '../core/QualityConfig';

export type DataOverlayMode = 'none' | 'landValue' | 'pollution' | 'services';
export type ActivePanelId = 'none' | 'government' | 'market' | 'graphics' | 'layers';

export interface PanelCallbacks {
  onClose: () => void;
  onTaxChange: (sector: keyof TaxRates, rate: number) => void;
  onBudgetChange: (factor: number) => void;
  onToggleOrdinance: (id: OrdinanceId) => void;
  onIssueBond: () => void;
  onRepayDebt: () => void;
  onQualityPreset: (id: QualityPresetId) => void;
  onToggleTiltShift: (enabled: boolean) => void;
  onSetHour: (hour: number) => void;
  onOverlayChange: (mode: DataOverlayMode) => void;
  onTriggerTestEmergency: (kind: 'fire' | 'crime' | 'medical') => void;
}

export function renderActivePanel(
  panel: ActivePanelId,
  container: HTMLElement,
  gov: GovernmentSystem,
  economy: EconomySnapshot,
  politics: PoliticsSnapshot,
  quality: QualityConfig,
  overlayMode: DataOverlayMode,
  fps: number,
  callbacks: PanelCallbacks,
): void {
  if (panel === 'none') {
    container.innerHTML = '';
    container.style.display = 'none';
    return;
  }

  container.style.display = 'flex';
  const closeBtnHtml = `
    <button class="icon-btn" id="drawer-close-btn" title="Cerrar panel" aria-label="Cerrar panel">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
        <path d="M18 6 6 18M6 6l12 12" />
      </svg>
    </button>
  `;

  if (panel === 'government') {
    const protestBanner = politics.protestActive
      ? `<div class="toast warning" style="width:100%;">
          <div class="toast-title">Protesta Activa en Alcaldia (${politics.protestParticipants})</div>
          <div>${escapeHtml(politics.protestReason ?? 'Descontento ciudadano')}</div>
        </div>`
      : '';

    const ordItems = ORDINANCE_LIST.map((id) => {
      const def = ORDINANCE_CATALOG[id];
      const active = gov.activeOrdinances.has(id);
      const fiscalLabel =
        def.dailyRevenue > 0
          ? `+$${def.dailyRevenue}/d`
          : `-$${def.dailyCost}/d`;
      return `
        <div class="toggle-item ${active ? 'active' : ''}" data-ordinance="${id}">
          <div>
            <div class="toggle-name">${def.label}</div>
            <div class="toggle-desc">${def.description}</div>
          </div>
          <span class="tabular" style="font-size:10.5px; color:${active ? 'var(--accent)' : 'var(--text-secondary)'}; flex-shrink:0;">${fiscalLabel}</span>
        </div>
      `;
    }).join('');

    container.innerHTML = `
      <div class="drawer-header">
        <div class="drawer-title">GOBIERNO Y POLITICA</div>
        ${closeBtnHtml}
      </div>
      ${protestBanner}
      <div>
        <div class="section-label">Impuestos por Sector</div>
        ${renderSlider('tax-res', 'Residencial', gov.taxes.residential * 100, 2, 35)}
        ${renderSlider('tax-com', 'Comercial', gov.taxes.commercial * 100, 2, 35)}
        ${renderSlider('tax-ind', 'Industrial', gov.taxes.industrial * 100, 2, 35)}
        ${renderSlider('tax-sales', 'IVA Consumo', gov.taxes.salesTax * 100, 0, 28)}
      </div>
      <div>
        <div class="section-label">Presupuesto de Servicios</div>
        ${renderSlider('gov-budget', 'Financiacion', gov.serviceBudgetFactor * 100, 50, 150)}
      </div>
      <div>
        <div class="section-label">Ordenanzas Municipales</div>
        ${ordItems}
      </div>
      <div>
        <div class="section-label">Deuda y Elecciones</div>
        <div class="inspector-rows" style="margin-bottom:8px;">
          <div class="inspector-row">
            <span class="inspector-key">Aprobacion Ciudadana</span>
            <span class="inspector-val tabular">${Math.round(politics.approval)}%</span>
          </div>
          <div class="inspector-row">
            <span class="inspector-key">Proxima Eleccion</span>
            <span class="inspector-val tabular">Dia ${politics.nextElectionDay}</span>
          </div>
          <div class="inspector-row">
            <span class="inspector-key">Deuda Municipal</span>
            <span class="inspector-val tabular">$${Math.round(gov.debt).toLocaleString()}</span>
          </div>
        </div>
        <div style="display:flex; gap:6px;">
          <button class="action-btn secondary" id="btn-issue-bond">Emitir Bono (+$5k)</button>
          <button class="action-btn secondary" id="btn-repay-debt">Pagar Deuda</button>
        </div>
      </div>
      <div>
        <div class="section-label">Despacho de Emergencias</div>
        <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:6px;">
          <button class="action-btn secondary" id="btn-emg-fire">Fuego</button>
          <button class="action-btn secondary" id="btn-emg-crime">Policia</button>
          <button class="action-btn secondary" id="btn-emg-med">Clinica</button>
        </div>
      </div>
    `;

    bindClose(container, callbacks);
    bindSlider(container, 'tax-res', (v) => callbacks.onTaxChange('residential', v / 100));
    bindSlider(container, 'tax-com', (v) => callbacks.onTaxChange('commercial', v / 100));
    bindSlider(container, 'tax-ind', (v) => callbacks.onTaxChange('industrial', v / 100));
    bindSlider(container, 'tax-sales', (v) => callbacks.onTaxChange('salesTax', v / 100));
    bindSlider(container, 'gov-budget', (v) => callbacks.onBudgetChange(v / 100));

    container.querySelectorAll('[data-ordinance]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-ordinance') as OrdinanceId | null;
        if (id) callbacks.onToggleOrdinance(id);
      });
    });
    container.querySelector('#btn-issue-bond')?.addEventListener('click', callbacks.onIssueBond);
    container.querySelector('#btn-repay-debt')?.addEventListener('click', callbacks.onRepayDebt);
    container.querySelector('#btn-emg-fire')?.addEventListener('click', () => callbacks.onTriggerTestEmergency('fire'));
    container.querySelector('#btn-emg-crime')?.addEventListener('click', () => callbacks.onTriggerTestEmergency('crime'));
    container.querySelector('#btn-emg-med')?.addEventListener('click', () => callbacks.onTriggerTestEmergency('medical'));
    return;
  }

  if (panel === 'market') {
    const infPct = (economy.inflationRate * 100).toFixed(1);
    const sparkFood = buildSparklineSvg(economy.priceHistoryFood, '#34d399');
    const sparkGoods = buildSparklineSvg(economy.priceHistoryGoods, '#f59e0b');
    container.innerHTML = `
      <div class="drawer-header">
        <div class="drawer-title">MERCADO Y ECONOMIA</div>
        ${closeBtnHtml}
      </div>
      ${economy.foodShortage ? `<div class="toast warning" style="width:100%;"><div class="toast-title">Alerta de Desabastecimiento</div><div>Stock critico de alimentos en mercados.</div></div>` : ''}
      <div>
        <div class="section-label">Precios Dinamicos</div>
        <div class="inspector-rows">
          <div class="inspector-row">
            <span class="inspector-key">Alimentos</span>
            <span class="inspector-val tabular">$${economy.prices.food.toFixed(2)}</span>
          </div>
          ${sparkFood}
          <div class="inspector-row" style="margin-top:6px;">
            <span class="inspector-key">Bienes</span>
            <span class="inspector-val tabular">$${economy.prices.goods.toFixed(2)}</span>
          </div>
          ${sparkGoods}
          <div class="inspector-row" style="margin-top:6px;">
            <span class="inspector-key">Inflacion Interdiaria</span>
            <span class="inspector-val tabular" style="color:${economy.inflationRate > 0.08 ? 'var(--amber)' : 'var(--accent)'};">${economy.inflationRate >= 0 ? '+' : ''}${infPct}%</span>
          </div>
        </div>
      </div>
      <div>
        <div class="section-label">Cadena Logistica (Fabrica -> Mercado)</div>
        <div class="inspector-rows">
          <div class="inspector-row">
            <span class="inspector-key">Alimentos en Mercados</span>
            <span class="inspector-val tabular">${economy.totalMarketFood} u</span>
          </div>
          <div class="inspector-row">
            <span class="inspector-key">Alimentos en Fabricas</span>
            <span class="inspector-val tabular">${economy.totalFactoryFood} u</span>
          </div>
          <div class="inspector-row">
            <span class="inspector-key">Bienes en Mercados</span>
            <span class="inspector-val tabular">${economy.totalMarketGoods} u</span>
          </div>
          <div class="inspector-row">
            <span class="inspector-key">Bienes en Fabricas</span>
            <span class="inspector-val tabular">${economy.totalFactoryGoods} u</span>
          </div>
          <div class="inspector-row">
            <span class="inspector-key">Ventas del Dia</span>
            <span class="inspector-val tabular">$${Math.round(economy.dailySalesVolume).toLocaleString()} (${economy.dailyTransactions})</span>
          </div>
        </div>
      </div>
    `;
    bindClose(container, callbacks);
    return;
  }

  if (panel === 'graphics') {
    const activePreset = quality.getPresetId();
    const presetsHtml = QUALITY_PRESET_ORDER.map((id) => {
      const p = QUALITY_PRESETS[id];
      return `
        <button class="preset-btn ${activePreset === id ? 'active' : ''}" data-preset="${id}">
          <div>${p.label}</div>
          <div style="font-size:9px; color:var(--text-muted); font-weight:400; margin-top:2px;">${p.shadowMapSize}px · ${p.ssaoEnabled ? 'GTAO' : 'Sin AO'}</div>
        </button>
      `;
    }).join('');
    const dofOn = quality.isDofActive();

    container.innerHTML = `
      <div class="drawer-header">
        <div class="drawer-title">GRAFICOS AAA</div>
        ${closeBtnHtml}
      </div>
      <div>
        <div class="section-label">Preset de Render (${Math.round(fps)} FPS · Escala ${Math.round(quality.getEffectiveRenderScale() * 100)}%)</div>
        <div class="preset-grid">${presetsHtml}</div>
      </div>
      <div>
        <div class="section-label">Post-Procesado HDR</div>
        <div class="toggle-item ${dofOn ? 'active' : ''}" id="toggle-tiltshift">
          <div>
            <div class="toggle-name">Tilt-Shift / DoF</div>
            <div class="toggle-desc">Enfoque miniatura cinematico y foco automatico interior.</div>
          </div>
          <span class="tabular" style="font-size:10.5px;">${dofOn ? 'ON' : 'OFF'}</span>
        </div>
      </div>
      <div>
        <div class="section-label">Iluminacion 24h (Prueba Directa)</div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
          <button class="action-btn secondary" data-hour="6.4">Amanecer</button>
          <button class="action-btn secondary" data-hour="12.5">Mediodia</button>
          <button class="action-btn secondary" data-hour="18.1">Atardecer</button>
          <button class="action-btn secondary" data-hour="22.8">Noche</button>
        </div>
      </div>
    `;
    bindClose(container, callbacks);
    container.querySelectorAll('[data-preset]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-preset') as QualityPresetId | null;
        if (id) callbacks.onQualityPreset(id);
      });
    });
    container.querySelector('#toggle-tiltshift')?.addEventListener('click', () => {
      callbacks.onToggleTiltShift(!dofOn);
    });
    container.querySelectorAll('[data-hour]').forEach((el) => {
      el.addEventListener('click', () => {
        const h = Number(el.getAttribute('data-hour'));
        if (Number.isFinite(h)) callbacks.onSetHour(h);
      });
    });
    return;
  }

  if (panel === 'layers') {
    const items: Array<{ id: DataOverlayMode; label: string; desc: string }> = [
      { id: 'none', label: 'Vista Normal', desc: 'Arquitectura PBR e interiores sin superposicion.' },
      { id: 'landValue', label: 'Valor del Suelo', desc: 'Zonas de alta prosperidad cerca de parques y rio.' },
      { id: 'pollution', label: 'Contaminacion', desc: 'Emisiones industriales frente a mitigacion verde.' },
      { id: 'services', label: 'Cobertura de Servicios', desc: 'Alcance combinado de clinica, policia y bomberos.' },
    ];
    container.innerHTML = `
      <div class="drawer-header">
        <div class="drawer-title">CAPAS DE DATOS</div>
        ${closeBtnHtml}
      </div>
      <div>
        ${items
          .map(
            (it) => `
          <div class="toggle-item ${overlayMode === it.id ? 'active' : ''}" data-overlay="${it.id}">
            <div>
              <div class="toggle-name">${it.label}</div>
              <div class="toggle-desc">${it.desc}</div>
            </div>
          </div>`,
          )
          .join('')}
      </div>
    `;
    bindClose(container, callbacks);
    container.querySelectorAll('[data-overlay]').forEach((el) => {
      el.addEventListener('click', () => {
        const mode = el.getAttribute('data-overlay') as DataOverlayMode | null;
        if (mode) callbacks.onOverlayChange(mode);
      });
    });
  }
}

function renderSlider(id: string, label: string, value: number, min: number, max: number): string {
  return `
    <div class="slider-row">
      <div class="slider-meta">
        <span style="color:var(--text-secondary);">${label}</span>
        <span class="tabular" id="${id}-val">${Math.round(value)}%</span>
      </div>
      <input type="range" id="${id}" min="${min}" max="${max}" step="1" value="${Math.round(value)}" />
    </div>
  `;
}

function bindSlider(container: HTMLElement, id: string, onChange: (val: number) => void): void {
  const input = container.querySelector(`#${id}`) as HTMLInputElement | null;
  const label = container.querySelector(`#${id}-val`) as HTMLElement | null;
  input?.addEventListener('input', () => {
    const num = Number(input.value);
    if (label) label.textContent = `${Math.round(num)}%`;
    onChange(num);
  });
}

function bindClose(container: HTMLElement, callbacks: PanelCallbacks): void {
  container.querySelector('#drawer-close-btn')?.addEventListener('click', callbacks.onClose);
}

function buildSparklineSvg(values: readonly number[], stroke: string): string {
  if (values.length < 2) {
    return `<svg width="100%" height="26" viewBox="0 0 260 26"><line x1="0" y1="13" x2="260" y2="13" stroke="${stroke}" stroke-opacity="0.35" stroke-width="1.5"/></svg>`;
  }
  const min = Math.min(...values) * 0.9;
  const max = Math.max(...values) * 1.1;
  const span = Math.max(0.5, max - min);
  const pts = values
    .map((v, idx) => {
      const x = (idx / (values.length - 1)) * 256 + 2;
      const y = 24 - ((v - min) / span) * 20;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return `<svg width="100%" height="26" viewBox="0 0 260 26" style="background:rgba(255,255,255,0.03); border-radius:6px;"><polyline fill="none" stroke="${stroke}" stroke-width="1.5" points="${pts}" /></svg>`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#39;';
      default: return ch;
    }
  });
}
