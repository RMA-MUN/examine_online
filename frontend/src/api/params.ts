import axios from './axios';
import type { ApiResponse } from '../types/api';

export interface EffectiveParams {
  'default.duration': string;
  'default.pass_score': string;
  'default.save_interval': string;
  'default.max_switch': string;
  'switch.show_objective_score': string;
  'switch.show_answer': string;
  'switch.auto_objective': string;
  'switch.ai_assist': string;
}

export const getEffectiveParams = (): Promise<ApiResponse<EffectiveParams>> =>
  axios.get('/api/params/effective') as Promise<ApiResponse<EffectiveParams>>;
