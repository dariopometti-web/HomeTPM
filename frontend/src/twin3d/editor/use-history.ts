/**
 * Simple undo/redo history hook for the RoomPlacement editor.
 * Keeps up to 20 past states + full redo stack. Every setState creates
 * a snapshot; calls to `set` also collapse consecutive identical pushes.
 */
import { useCallback, useRef, useState } from 'react';

export interface HistoryControls {
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  clear: () => void;
}

const MAX_HISTORY = 20;

export function useHistory<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void, HistoryControls] {
  const [present, setPresent] = useState<T>(initial);
  const pastRef = useRef<T[]>([]);
  const futureRef = useRef<T[]>([]);
  const [tick, setTick] = useState(0);

  const set = useCallback((next: T | ((prev: T) => T)) => {
    setPresent((prev) => {
      const value = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      // Skip no-op pushes (referential equality)
      if (Object.is(value, prev)) return prev;
      pastRef.current = [...pastRef.current, prev].slice(-MAX_HISTORY);
      futureRef.current = [];
      setTick((t) => t + 1);
      return value;
    });
  }, []);

  const undo = useCallback(() => {
    if (pastRef.current.length === 0) return;
    const prevState = pastRef.current[pastRef.current.length - 1];
    pastRef.current = pastRef.current.slice(0, -1);
    setPresent((cur) => {
      futureRef.current = [cur, ...futureRef.current];
      return prevState;
    });
    setTick((t) => t + 1);
  }, []);

  const redo = useCallback(() => {
    if (futureRef.current.length === 0) return;
    const nextState = futureRef.current[0];
    futureRef.current = futureRef.current.slice(1);
    setPresent((cur) => {
      pastRef.current = [...pastRef.current, cur];
      return nextState;
    });
    setTick((t) => t + 1);
  }, []);

  const clear = useCallback(() => {
    pastRef.current = [];
    futureRef.current = [];
    setTick((t) => t + 1);
  }, []);

  // tick forces re-render so canUndo/canRedo stay reactive
  void tick;
  return [
    present,
    set,
    {
      undo, redo, clear,
      canUndo: pastRef.current.length > 0,
      canRedo: futureRef.current.length > 0,
    },
  ];
}
