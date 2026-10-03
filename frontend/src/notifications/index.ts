// HomeTPM local notifications helper.
// Schedules multi-tier reminders for a task based on its next_due date and category.
// Strategy (in hours before the task is due):
//   - Maintenance:  72h (3d), 24h (1d), 3h  + a "due now" ping at due time
//   - Cleaning:     24h (1d),  3h                 (skip 3d — daily/weekly noise)
//   - If a tier is in the past, it is skipped.
// A stable set of scheduled notification ids is stored in AsyncStorage per task id,
// so we can cancel & reschedule cleanly when tasks are completed or updated.

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import i18n from '@/src/i18n';
import { storage } from '@/src/utils/storage';
import type { Task } from '@/src/api';

// ---------- Types ----------
type ReminderTier = { hoursBefore: number; kind: 'ahead' | 'due' };

const MAINTENANCE_TIERS: ReminderTier[] = [
  { hoursBefore: 72, kind: 'ahead' },
  { hoursBefore: 24, kind: 'ahead' },
  { hoursBefore: 3, kind: 'ahead' },
  { hoursBefore: 0, kind: 'due' },
];

const CLEANING_TIERS: ReminderTier[] = [
  { hoursBefore: 24, kind: 'ahead' },
  { hoursBefore: 3, kind: 'ahead' },
];

const SCHED_MAP_KEY = 'homeflow.notifications.map.v1';
const ENABLED_KEY = 'homeflow.notifications.enabled';
const PERM_ASKED_KEY = 'homeflow.notifications.perm_asked';

// ---------- Foreground display handler ----------
// FASE 5 — handler module-scope è ora registrato una sola volta in
// `app/_layout.tsx` (per servire sia local reminders che remote push).
// Lasciamo qui solo i canali Android, creati defensively quando
// `ensurePermissions()` ottiene il grant: setNotificationChannelAsync è
// idempotente, e serve nel caso l'utente abbia disinstallato/reinstallato
// l'app azzerando i canali.

// ---------- Utilities ----------
async function getScheduleMap(): Promise<Record<string, string[]>> {
  try {
    const raw = await storage.getItem<string>(SCHED_MAP_KEY, '');
    if (raw) return JSON.parse(raw) as Record<string, string[]>;
  } catch {}
  return {};
}

async function setScheduleMap(map: Record<string, string[]>): Promise<void> {
  try { await storage.setItem(SCHED_MAP_KEY, JSON.stringify(map)); } catch {}
}

// Best-effort translation for a task name to the currently active language.
// (This mirrors translateTaskName in api.ts but avoids a circular import.)
function taskDisplayName(task: Pick<Task, 'name' | 'key'>): string {
  if (!task.key) return task.name;
  if (task.key.startsWith('maintenance.')) {
    const preset = task.key.slice('maintenance.'.length);
    return i18n.t(`presets.maintenance.${preset}.name`, { defaultValue: task.name });
  }
  return i18n.t(`presets.tasks.${task.key}.name`, { defaultValue: task.name });
}

// ---------- Permissions ----------
export async function areNotificationsEnabled(): Promise<boolean> {
  try {
    const raw = await storage.getItem<string>(ENABLED_KEY, '');
    if (raw === 'false') return false;
    return true; // default on
  } catch { return true; }
}

export async function setNotificationsEnabled(on: boolean): Promise<void> {
  try { await storage.setItem(ENABLED_KEY, on ? 'true' : 'false'); } catch {}
  if (!on) {
    // Cancel everything we scheduled.
    await cancelAllHomeTPMNotifications();
  }
}

export async function ensurePermissions(promptIfUndetermined = true): Promise<{
  granted: boolean;
  canAskAgain: boolean;
  requested: boolean;
}> {
  // Web / simulators without notification hardware still respond with status.
  try {
    const current = await Notifications.getPermissionsAsync();
    let status = current.status;
    let canAsk = current.canAskAgain ?? true;
    let requested = false;

    if (status !== 'granted') {
      if (!promptIfUndetermined) return { granted: false, canAskAgain: canAsk, requested: false };
      if (canAsk) {
        try { await storage.setItem(PERM_ASKED_KEY, 'true'); } catch {}
        const req = await Notifications.requestPermissionsAsync({
          ios: { allowAlert: true, allowBadge: false, allowSound: true },
        });
        status = req.status;
        canAsk = req.canAskAgain ?? false;
        requested = true;
      }
    }
    if (Platform.OS === 'android' && status === 'granted') {
      try {
        await Notifications.setNotificationChannelAsync('homeflow-reminders', {
          name: 'Home reminders',
          importance: Notifications.AndroidImportance.HIGH,
          vibrationPattern: [0, 200, 100, 200],
        });
      } catch {}
    }
    return { granted: status === 'granted', canAskAgain: canAsk, requested };
  } catch {
    return { granted: false, canAskAgain: false, requested: false };
  }
}

// ---------- Scheduling ----------
export async function cancelForTask(taskId: string): Promise<void> {
  const map = await getScheduleMap();
  const ids = map[taskId] || [];
  for (const id of ids) {
    try { await Notifications.cancelScheduledNotificationAsync(id); } catch {}
  }
  delete map[taskId];
  await setScheduleMap(map);
}

export async function cancelAllHomeTPMNotifications(): Promise<void> {
  const map = await getScheduleMap();
  for (const ids of Object.values(map)) {
    for (const id of ids) {
      try { await Notifications.cancelScheduledNotificationAsync(id); } catch {}
    }
  }
  await setScheduleMap({});
}

/**
 * Schedules reminders for a single task.
 * Returns the number of reminders actually scheduled.
 */
export async function scheduleForTask(task: Task): Promise<number> {
  if (!(await areNotificationsEnabled())) return 0;
  // Cancel any previously scheduled reminders for this task first.
  await cancelForTask(task.id);

  const perm = await ensurePermissions(false);
  if (!perm.granted) return 0;

  const due = task.next_due ? new Date(task.next_due) : null;
  if (!due || isNaN(due.getTime())) return 0;

  const now = Date.now();
  const tiers = task.category === 'maintenance' ? MAINTENANCE_TIERS : CLEANING_TIERS;
  const displayName = taskDisplayName(task);
  const map = await getScheduleMap();
  const ids: string[] = [];

  for (const tier of tiers) {
    const fireAt = due.getTime() - tier.hoursBefore * 3600_000;
    // Skip past reminders (with a small guard band of 60s to avoid firing instantly).
    if (fireAt <= now + 60_000) continue;
    const secondsFromNow = Math.max(1, Math.round((fireAt - now) / 1000));

    const title = tier.kind === 'due'
      ? i18n.t('notifications.title_due')
      : i18n.t(
          tier.hoursBefore >= 24
            ? 'notifications.title_days_ahead'
            : 'notifications.title_hours_ahead',
          { n: tier.hoursBefore >= 24 ? Math.round(tier.hoursBefore / 24) : tier.hoursBefore },
        );

    const body = i18n.t('notifications.body', {
      task: displayName,
      defaultValue: displayName,
    });

    try {
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title,
          body,
          data: { task_id: task.id, kind: tier.kind, hours_before: tier.hoursBefore },
          sound: true,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
          seconds: secondsFromNow,
          channelId: Platform.OS === 'android' ? 'homeflow-reminders' : undefined,
        } as any,
      });
      ids.push(id);
    } catch (e) {
      // Ignore individual failure so other tiers still schedule.
      // eslint-disable-next-line no-console
      console.warn('[notifications] schedule failed', e);
    }
  }

  if (ids.length > 0) {
    map[task.id] = ids;
    await setScheduleMap(map);
  } else {
    delete map[task.id];
    await setScheduleMap(map);
  }
  return ids.length;
}

/**
 * Reschedule the full task list. Called after language change or full data reload.
 * Idempotent — cancels + reschedules known tasks.
 */
export async function syncSchedule(tasks: Task[]): Promise<{ scheduled: number; skipped: number }> {
  if (!(await areNotificationsEnabled())) return { scheduled: 0, skipped: tasks.length };
  const perm = await ensurePermissions(false);
  if (!perm.granted) return { scheduled: 0, skipped: tasks.length };

  // Cancel & wipe existing schedule to avoid orphan reminders after deletions.
  await cancelAllHomeTPMNotifications();
  let scheduled = 0;
  let skipped = 0;
  for (const t of tasks) {
    const n = await scheduleForTask(t);
    if (n > 0) scheduled += n; else skipped += 1;
  }
  return { scheduled, skipped };
}

export async function getScheduledCount(): Promise<number> {
  const map = await getScheduleMap();
  return Object.values(map).reduce((a, ids) => a + ids.length, 0);
}
