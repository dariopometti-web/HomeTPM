import axios from 'axios';

const BASE = process.env.EXPO_PUBLIC_BACKEND_URL;
export const api = axios.create({
  baseURL: `${BASE}/api`,
  timeout: 30000,
});

export type RecurrenceRule = {
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom_days';
  interval: number;
};

export type ChecklistItem = { id: string; label: string; mandatory: boolean };

export type Task = {
  id: string;
  name: string;
  room_id?: string | null;
  icon: string;
  frequency_label: string;
  recurrence: RecurrenceRule;
  estimated_duration_min: number;
  difficulty: 'easy' | 'medium' | 'hard';
  products: string[];
  tools: string[];
  safety_tips: string[];
  checklist: ChecklistItem[];
  notes?: string | null;
  next_due: string;
  last_completed_at?: string | null;
  created_at: string;
};

export type Room = { id: string; name: string; icon: string; color: string; created_at: string };

export type Completion = {
  id: string;
  task_id: string;
  completed_at: string;
  time_spent_min?: number | null;
  notes?: string | null;
  photo_base64?: string | null;
  completed_steps: string[];
};

export type Dashboard = {
  today: Task[];
  upcoming: Task[];
  overdue: Task[];
  counts: { today: number; upcoming: number; overdue: number; total_tasks: number; completed_last_7_days: number };
  health_score: number;
  completion_pct: number;
};

export type Stats = {
  completed_last_30_days: number;
  completed_last_7_days: number;
  missed_last_7_days: number;
  most_delayed_task: Task | null;
  most_delayed_days: number;
  consistency_pct: number;
  home_health_score: number;
};

export const HomePM = {
  dashboard: () => api.get<Dashboard>('/dashboard').then(r => r.data),
  stats: () => api.get<Stats>('/stats').then(r => r.data),
  rooms: () => api.get<Room[]>('/rooms').then(r => r.data),
  createRoom: (data: Partial<Room>) => api.post<Room>('/rooms', data).then(r => r.data),
  deleteRoom: (id: string) => api.delete(`/rooms/${id}`),
  tasks: (room_id?: string) => api.get<Task[]>('/tasks', { params: room_id ? { room_id } : {} }).then(r => r.data),
  task: (id: string) => api.get<Task>(`/tasks/${id}`).then(r => r.data),
  createTask: (data: any) => api.post<Task>('/tasks', data).then(r => r.data),
  updateTask: (id: string, data: any) => api.patch<Task>(`/tasks/${id}`, data).then(r => r.data),
  deleteTask: (id: string) => api.delete(`/tasks/${id}`),
  completions: (task_id?: string) => api.get<Completion[]>('/completions', { params: task_id ? { task_id } : {} }).then(r => r.data),
  complete: (data: any) => api.post<Completion>('/completions', data).then(r => r.data),
  aiTips: (payload: { task_id?: string; task_name?: string; context?: string; floor_type?: string }) =>
    api.post('/ai/tips', payload).then(r => r.data),
  floorRec: (t: string) => api.get(`/floor-recommendations/${t}`).then(r => r.data),
};
