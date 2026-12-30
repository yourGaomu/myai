import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { BackHandler, Platform, StyleSheet, View } from "react-native";

type OverlayEntry = {
  id: string;
  node: ReactNode;
};

type OverlayPortalContextValue = {
  entries: OverlayEntry[];
  remove: (id: string) => void;
  setCloseHandler: (id: string, handler?: () => void) => void;
  upsert: (id: string, node: ReactNode) => void;
  closeTop: () => boolean;
};

const OverlayPortalContext = createContext<OverlayPortalContextValue | null>(null);

const useIsomorphicLayoutEffect = typeof useLayoutEffect === "function" ? useLayoutEffect : useEffect;

// 主窗口级弹层宿主：在当前 React Native Activity 窗口内直接渲染弹层，
// 避免 Android <Modal> 新建 Dialog 窗口触发系统日夜模式导航栏反白。
export function OverlayPortalProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<OverlayEntry[]>([]);
  const entriesRef = useRef<OverlayEntry[]>([]);
  const closeHandlersRef = useRef(new Map<string, (() => void) | undefined>());

  const upsert = useCallback((id: string, node: ReactNode) => {
    setEntries((current) => {
      const index = current.findIndex((item) => item.id === id);
      let next: OverlayEntry[];
      if (index === -1) {
        next = [...current, { id, node }];
      } else if (current[index].node === node) {
        return current;
      } else {
        next = current.slice();
        next[index] = { id, node };
      }
      entriesRef.current = next;
      return next;
    });
  }, []);

  const remove = useCallback((id: string) => {
    closeHandlersRef.current.delete(id);
    setEntries((current) => {
      if (!current.some((item) => item.id === id)) {
        return current;
      }
      const next = current.filter((item) => item.id !== id);
      entriesRef.current = next;
      return next;
    });
  }, []);

  const setCloseHandler = useCallback((id: string, handler?: () => void) => {
    closeHandlersRef.current.set(id, handler);
  }, []);

  const closeTop = useCallback(() => {
    const list = entriesRef.current;
    if (list.length === 0) {
      return false;
    }
    const top = list[list.length - 1];
    const handler = closeHandlersRef.current.get(top.id);
    handler?.();
    return true;
  }, []);

  const value = useMemo<OverlayPortalContextValue>(
    () => ({ closeTop, entries, remove, setCloseHandler, upsert }),
    [closeTop, entries, remove, setCloseHandler, upsert],
  );

  return (
    <OverlayPortalContext.Provider value={value}>
      {children}
    </OverlayPortalContext.Provider>
  );
}

export function OverlayPortalHost() {
  const portal = useContext(OverlayPortalContext);
  const hasEntries = Boolean(portal && portal.entries.length > 0);
  const closeTop = portal?.closeTop;

  useEffect(() => {
    if (!hasEntries || !closeTop || Platform.OS !== "android") {
      return;
    }
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => closeTop());
    return () => subscription.remove();
  }, [closeTop, hasEntries]);

  useEffect(() => {
    if (!hasEntries || !closeTop || Platform.OS !== "web" || typeof window === "undefined") {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (closeTop()) {
          event.stopPropagation();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [closeTop, hasEntries]);

  if (!portal || portal.entries.length === 0) {
    return null;
  }

  return (
    <View pointerEvents="box-none" style={styles.host}>
      {portal.entries.map((entry) => (
        <View key={entry.id} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          {entry.node}
        </View>
      ))}
    </View>
  );
}

export function OverlayModal({
  children,
  onRequestClose,
  visible,
}: {
  children: ReactNode;
  onRequestClose?: () => void;
  visible: boolean;
}) {
  const portal = useContext(OverlayPortalContext);
  const id = useId();
  const remove = portal?.remove;
  const setCloseHandler = portal?.setCloseHandler;
  const upsert = portal?.upsert;

  useIsomorphicLayoutEffect(() => {
    if (!setCloseHandler) {
      return;
    }
    if (visible) {
      setCloseHandler(id, onRequestClose);
    }
  }, [id, onRequestClose, setCloseHandler, visible]);

  useIsomorphicLayoutEffect(() => {
    if (!upsert || !remove) {
      return;
    }
    if (visible) {
      upsert(id, children);
    } else {
      remove(id);
    }
  }, [children, id, remove, upsert, visible]);

  useEffect(() => {
    if (!remove) {
      return;
    }
    return () => remove(id);
  }, [id, remove]);

  // 无 Provider 环境（如独立单元测试）回退为原地全屏渲染。
  if (!portal) {
    return visible ? <View style={StyleSheet.absoluteFill}>{children}</View> : null;
  }

  return null;
}

const styles = StyleSheet.create({
  host: {
    ...StyleSheet.absoluteFill,
    elevation: 90,
    zIndex: 90,
  },
});
