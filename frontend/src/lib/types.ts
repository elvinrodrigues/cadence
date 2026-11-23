export type BlockStatus = 'planned' | 'done' | 'partial' | 'skipped' | 'moved';

export type BlockKind = 'planned' | 'logged';

export type CategoryType =
  | 'focus'
  | 'essential'
  | 'leisure'
  | 'waste'
  | 'social'
  | 'rest';

export type SkipReason =
  | 'tired'
  | 'distracted'
  | 'overran'
  | 'priorities_changed'
  | 'other';

export type TaskStatus = 'open' | 'done' | 'dropped';

export type TaskPriority = 1 | 2 | 3;

export interface Task {
  id: number;
  title: string;
  notes: string;
  category_id: number | null;
  status: TaskStatus;
  priority: TaskPriority;
  due_date: string | null;
  estimate_min: number | null;
  focus_date: string | null;
  done_at?: string | null;
  created_at: string;
  updated_at: string;
  category_name?: string | null;
  category_color?: string | null;
  category_type?: CategoryType | null;
  category_private?: boolean;
  block_count: number;
  planned_minutes: number;
  done_minutes: number;
  next_block_start?: string | null;
}

export interface CreateTaskPayload {
  title: string;
  notes?: string;
  category_id?: number | null;
  priority?: TaskPriority;
  due_date?: string | null;
  estimate_min?: number | null;
}

export interface UpdateTaskPayload {
  title: string;
  notes?: string;
  category_id?: number | null;
  priority?: TaskPriority;
  due_date?: string | null;
  estimate_min?: number | null;
}

export type ReactionKey = 'clap' | 'fire' | 'muscle' | 'heart';

export interface Reaction {
  user_id: number;
  emoji: ReactionKey;
  created_at: string;
}

export interface Block {
  id: number;
  title: string;
  category_id: number | null;
  category_name?: string | null;
  category_color?: string | null;
  start_at: string; // ISO string
  end_at: string; // ISO string
  status: BlockStatus;
  kind: BlockKind;
  category_type?: CategoryType;
  category_private?: boolean;
  task_id?: number | null;
  task_title?: string | null;
  actual_start_at?: string | null;
  actual_end_at?: string | null;
  skip_reason: string | null;
  skip_note?: string;
  move_count: number;
  /** Partner reactions (done/partial blocks only). */
  reactions?: Reaction[] | null;
  note: string;
  template_id?: number | null;
  template_date?: string | null;
  created_at: string;
  updated_at: string;
  warnings?: string[];
}

export interface Category {
  id: number;
  name: string;
  color: string;
  type: CategoryType;
  private: boolean;
  archived: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  weekly_target_min?: number | null;
}

export interface Habit {
  id: number;
  name: string;
  active: boolean;
  created_at: string;
  updated_at: string;
  done?: boolean;
  streak?: number;
  hit_rate?: number;
}

export interface SleepLog {
  date: string; // YYYY-MM-DD
  sleep_at: string; // ISO UTC
  wake_at: string; // ISO UTC
  quality: number; // 1-5
  created_at: string;
  updated_at: string;
  duration_minutes?: number;
  duration_hours: number;
  target_gap_hours?: number;
  is_under_six_hours?: boolean;
}

export interface SleepSummary {
  average_hours_last_7_days: number;
  under_six_hours_count: number;
  target_gap_hours: number;
  today_log?: SleepLog | null;
}

export interface DailyReview {
  date: string; // YYYY-MM-DD
  rating: number; // 1-5
  wins: string;
  misses: string;
  count_unresolved: number;
  closed_at: string;
  created_at: string;
  updated_at: string;
}

export interface Template {
  id: number;
  title: string;
  category_id: number | null;
  category_name?: string | null;
  category_color?: string | null;
  weekdays: number[]; // 1=Mon .. 7=Sun
  start_time: string; // "09:00"
  end_time: string; // "10:30"
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface DayWorkload {
  date: string; // YYYY-MM-DD
  focus_hours: number;
  total_scheduled_hours: number;
  awake_hours: number;
  buffer_hours: number;
  buffer_percentage: number;
  has_focus_warning: boolean;
  has_buffer_warning: boolean;
  overlapping_block_ids?: number[];
  blocks: Block[];
}

export interface FreeGap {
  start: number;
  end: number;
}

export interface DebtResponse {
  count: number;
  blocks: Block[];
}

export interface WeekResponse {
  week_start: string;
  week_end: string;
  awake_hours: number;
  days: DayWorkload[];
}

export interface UpcomingResponse {
  start_date: string;
  days_count: number;
  debt_count: number;
  debt_blocks: Block[];
  days: DayWorkload[];
}

export type Settings = Record<string, string>;

export interface ApplyTemplatesResponse {
  ok: boolean;
  created_count: number;
}

export interface CategoryPayload {
  name: string;
  color: string;
  type: CategoryType;
  private?: boolean;
  archived?: boolean;
  sort_order?: number;
}

export interface CreateBlockPayload {
  title: string;
  category_id: number | null;
  start_at: string;
  end_at: string;
  note?: string;
  kind?: BlockKind;
  task_id?: number | null;
}

export interface UpdateBlockPayload {
  title: string;
  category_id: number | null;
  note?: string;
  status: BlockStatus;
  skip_reason: string | null;
  start_at: string;
  end_at: string;
  kind?: BlockKind;
  task_id?: number | null;
}

export interface CreateTemplatePayload {
  title: string;
  category_id: number | null;
  weekdays: number[];
  start_time: string;
  end_time: string;
  active?: boolean;
}

export interface LogSleepPayload {
  date: string;
  sleep_at: string;
  wake_at: string;
  quality: number;
}

export interface CloseDayPayload {
  date: string;
  rating: number;
  wins: string;
  misses: string;
}

export interface PushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

export interface PushSubscriptionPayload {
  endpoint: string;
  keys: PushSubscriptionKeys;
}

export interface PushKeyResponse {
  public_key: string;
}

export interface PushStatusResponse {
  devices: number;
}

export interface PushDelivery {
  device_id: number;
  ok: boolean;
  removed: boolean;
  error?: string;
}

export interface PushTestResponse {
  devices: number;
  sent: number;
  results?: PushDelivery[];
}

// ok = last attempt delivered; pending = nothing sent yet; failing = last attempt failed.
export type PushDeviceStatus = 'ok' | 'pending' | 'failing';

export interface PushDevice {
  id: number;
  endpoint_id: string; // sha256 hex of the endpoint (see pushEndpointId in lib/push.ts)
  host: string;
  user_agent: string;
  label: string; // e.g. "Chrome · Android"
  status: PushDeviceStatus;
  created_at: string;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_failure_at: string | null;
  failure_count: number;
  last_error: string;
}

export interface TargetProgress {
  category_id: number;
  name: string;
  color: string;
  private: boolean;
  target_min: number;
  done_min: number;
  planned_min: number;
  remaining_min: number;
  expected_min: number;
  behind_pace: boolean;
}

export interface WeekTargets {
  week_start: string;
  week_end: string;
  days_left: number;
  targets: TargetProgress[];
}

export interface Deadline {
  id: number;
  title: string;
  date: string; // YYYY-MM-DD (IST)
  category_id: number | null;
  category_name?: string | null;
  category_color?: string | null;
  created_at: string;
}

export interface DeadlinePayload {
  title: string;
  date: string;
  category_id: number | null;
}

export interface SetActualPayload {
  actual_start_at: string | null;
  actual_end_at: string | null;
}

export interface TypeMinutes {
  type: string;
  planned_min: number;
  done_min: number;
  logged_min: number;
  skipped_min: number;
}

export interface CategoryMinutes {
  category_id: number | null;
  name: string;
  color: string;
  type: string;
  private: boolean;
  planned_min: number;
  done_min: number;
  logged_min: number;
}

export interface BlockOutcomes {
  planned: number;
  done: number;
  partial: number;
  skipped: number;
  unresolved: number;
  upcoming: number;
  logged: number;
}

export interface ActualStats {
  tracked_blocks: number;
  planned_min: number;
  actual_min: number;
  avg_start_delay_min: number | null;
}

export interface DayReviewLine {
  date: string;
  rating: number;
  wins: string;
  misses: string;
  unresolved: number;
}

export interface SleepStats {
  nights: number;
  avg_hours: number | null;
  under_six: number;
  avg_quality: number | null;
}

export interface TaskStats {
  completed: number;
  created: number;
  overdue_open: number;
}

export interface WeekSummary {
  week_start: string;
  week_end: string;
  by_type: TypeMinutes[];
  by_category: CategoryMinutes[];
  blocks: BlockOutcomes;
  skip_reasons: Record<string, number>;
  actual: ActualStats;
  days: DayReviewLine[];
  days_closed: number;
  avg_rating: number | null;
  sleep: SleepStats;
  tasks: TaskStats;
  day_stats?: DayStats[];
  moves?: number;
  habits?: HabitWeek[];
  ai_review?: AIReview | null;
}

export interface DayStats {
  date: string;
  planned_min: number;
  done_min: number;
  logged_min: number;
  skipped_min: number;
  focus_min: number;
  done: number;
  partial: number;
  skipped: number;
  unresolved: number;
  completion_pct: number | null;
  moves: number;
  sleep_hours: number | null;
  wake_at: string | null;
  untracked_min: number | null;
  rating: number | null;
}

export interface HabitWeek {
  id: number;
  name: string;
  done_days: string[];
}

export interface AIReview {
  week_start: string;
  content: string;
  updated_at: string;
}
