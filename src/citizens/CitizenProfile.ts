import { OutfitRole } from '../animation/HybridCitizenRig';
import { IkPosture } from '../city/InteriorLayoutBuilder';
import { CitizenNeeds } from './CitizenNeeds';

export type CitizenActivity =
  | 'sleeping'
  | 'breakfast'
  | 'commuting_work'
  | 'working'
  | 'commuting_market'
  | 'shopping'
  | 'commuting_social'
  | 'socializing'
  | 'commuting_home'
  | 'dinner'
  | 'relaxing'
  | 'commuting_clinic'
  | 'medical_care'
  | 'protesting'
  | 'fleeing';

export const ACTIVITY_LABELS: Readonly<Record<CitizenActivity, string>> = {
  sleeping: 'Durmiendo en cama',
  breakfast: 'Desayunando en casa',
  commuting_work: 'En camino al trabajo',
  working: 'Trabajando',
  commuting_market: 'Yendo al mercado',
  shopping: 'Comprando alimentos',
  commuting_social: 'Yendo al parque / cafe',
  socializing: 'Socializando',
  commuting_home: 'Volviendo a casa',
  dinner: 'Cenando en casa',
  relaxing: 'Descansando en casa',
  commuting_clinic: 'Yendo a la clinica',
  medical_care: 'Atencion medica',
  protesting: 'Protestando en Alcaldia',
  fleeing: 'Evadiendo emergencia',
};

export interface CitizenProfile {
  id: string;
  name: string;
  age: number;
  occupation: string;
  outfitRole: OutfitRole;
  colorSeed: number;
  householdId: string;
  homeBuildingId: string;
  workBuildingId: string | null;
  salaryPerShift: number;
  balance: number;
  pantryFood: number;
  pantryGoods: number;
  health: number; // [0..100]
  personalApproval: number; // [0..100]
  needs: CitizenNeeds;
  activity: CitizenActivity;
  posture: IkPosture;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  currentBuildingId: string | null;
  currentFloorIndex: number;
  reservedSlotId: string | null;
  carryingBag: boolean;
  protesting: boolean;
  earnedToday: boolean;
  ateBreakfastToday: boolean;
  ateDinnerToday: boolean;
  shoppedToday: boolean;
  lastDayProcessed: number;
  protestReason: string | null;
  path: Array<{ x: number; y: number; z: number; buildingId: string | null; floorIndex: number }>;
  pathIndex: number;
  activityTimer: number;
  lookAtTarget: { x: number; y: number; z: number } | null;
}

export const FIRST_NAMES: readonly string[] = [
  'Mateo', 'Lucia', 'Diego', 'Sofia', 'Andres', 'Camila', 'Gabriel', 'Valeria',
  'Julian', 'Elena', 'Tomas', 'Mariana', 'Lucas', 'Isabella', 'Nicolas', 'Clara',
  'Samuel', 'Daniela', 'David', 'Paula', 'Rafael', 'Natalia', 'Adrian', 'Carolina',
  'Martin', 'Irene', 'Javier', 'Carmen', 'Oscar', 'Beatriz', 'Hugo', 'Sara',
];

export const LAST_NAMES: readonly string[] = [
  'Mendoza', 'Herrera', 'Salazar', 'Rojas', 'Castillo', 'Vargas', 'Navarro', 'Morales',
  'Delgado', 'Paredes', 'Rios', 'Ortega', 'Vega', 'Acosta', 'Soto', 'Fuentes',
  'Campos', 'Molina', 'Guerrero', 'Silva', 'Nunez', 'Medina', 'Romero', 'Cabrera',
];
