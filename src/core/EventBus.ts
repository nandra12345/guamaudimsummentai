import type { AppState, GestureType, NormalizedPoint } from '../config/constants';

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
  score: number;
  isPreferredIntegrated: boolean;
}

export interface AppEventMap {
  'camera:ready': {
    videoWidth: number;
    videoHeight: number;
    deviceId: string;
    deviceLabel: string;
    mirrored: boolean;
  };
  'camera:toggled': {
    enabled: boolean;
  };
  'camera:devices': {
    devices: CameraDeviceInfo[];
    activeDeviceId: string | null;
  };
  'camera:error': {
    message: string;
  };
  'gesture:frame': {
    gesture: GestureType | null;
    confidence: number;
    anchor?: NormalizedPoint;
    timestamp: number;
  };
  'state:changed': {
    previous: AppState;
    current: AppState;
    gesture: GestureType | null;
    progress: number;
  };
  'charge:progress': {
    gesture: GestureType;
    progress: number;
  };
  'effect:trigger': {
    gesture: GestureType;
    anchor?: NormalizedPoint;
  };
  'effect:stop': {
    gesture: GestureType | null;
  };
  'audio:toggled': {
    muted: boolean;
  };
  'vision:ready': {
    ready: boolean;
  };
  'vision:error': {
    message: string;
  };
  'ui:preview-gesture': {
    gesture: GestureType | null;
  };
}

type EventHandler<T> = (payload: T) => void;

export class EventBus {
  private listeners = new Map<keyof AppEventMap, Set<EventHandler<never>>>();

  on<K extends keyof AppEventMap>(event: K, handler: EventHandler<AppEventMap[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as EventHandler<never>);
    return () => this.off(event, handler);
  }

  once<K extends keyof AppEventMap>(event: K, handler: EventHandler<AppEventMap[K]>): () => void {
    const unsubscribe = this.on(event, (payload) => {
      unsubscribe();
      handler(payload);
    });
    return unsubscribe;
  }

  off<K extends keyof AppEventMap>(event: K, handler: EventHandler<AppEventMap[K]>): void {
    const set = this.listeners.get(event);
    if (!set) return;
    set.delete(handler as EventHandler<never>);
    if (set.size === 0) {
      this.listeners.delete(event);
    }
  }

  emit<K extends keyof AppEventMap>(event: K, payload: AppEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      (handler as EventHandler<AppEventMap[K]>)(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
