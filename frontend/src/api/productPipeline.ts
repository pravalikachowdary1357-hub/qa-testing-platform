import { apiFetch } from './client';

export type StageState = 'NOT_STARTED' | 'IN_PROGRESS' | 'DONE' | 'ATTENTION' | 'NOT_SUPPORTED';

export interface PipelineStage {
  key: string;
  label: string;
  state: StageState;
  summary: string;
}

export interface ProductPipelineRow {
  productId: string;
  name: string;
  productKey: string | null;
  status: string;
  currentStep: string;
  progressPct: number;
  stages: PipelineStage[];
}

export interface ProductPipeline {
  stageLabels: string[];
  products: ProductPipelineRow[];
}

export function fetchProductPipeline(): Promise<ProductPipeline> {
  return apiFetch<ProductPipeline>('/product-pipeline');
}
