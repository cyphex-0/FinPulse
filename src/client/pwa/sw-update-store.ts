export interface SwUpdateState {
  needRefresh: boolean;
  offlineReady: boolean;
  isUpdating: boolean;
}

export interface SwUpdateStore {
  getState: () => SwUpdateState;
  setUpdateHandler: (handler: (reloadPage?: boolean) => Promise<void>) => void;
  markNeedRefresh: () => void;
  markOfflineReady: () => void;
  dismissRefresh: () => void;
  applyUpdate: () => Promise<void>;
  subscribe: (listener: () => void) => () => void;
}

export function createSwUpdateStore(): SwUpdateStore {
  let state: SwUpdateState = {
    needRefresh: false,
    offlineReady: false,
    isUpdating: false,
  };
  let updateHandler: ((reloadPage?: boolean) => Promise<void>) | null = null;
  const listeners = new Set<() => void>();

  const emit = (next: SwUpdateState): void => {
    state = next;
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    getState: () => state,
    setUpdateHandler: (handler) => {
      updateHandler = handler;
    },
    markNeedRefresh: () => {
      emit({ ...state, needRefresh: true, isUpdating: false });
    },
    markOfflineReady: () => {
      emit({ ...state, offlineReady: true });
    },
    dismissRefresh: () => {
      emit({ ...state, needRefresh: false, isUpdating: false });
    },
    applyUpdate: async () => {
      if (!updateHandler || state.isUpdating) {
        return;
      }
      emit({ ...state, isUpdating: true });
      try {
        await updateHandler(true);
      } catch {
        emit({ ...state, isUpdating: false });
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const swUpdateStore = createSwUpdateStore();
