import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { space } from "../constants/theme";
import { useAppTheme, useThemedStyles } from "../theme/ThemeProvider";

export type MobileScrollContextValue = {
  scrollToTop: (animated?: boolean) => void;
};

export const MobileScrollContext = createContext<MobileScrollContextValue>({
  scrollToTop: () => {},
});

export function useMobileScrollShell(): MobileScrollContextValue {
  return useContext(MobileScrollContext);
}

type Props = {
  backgroundLayer?: ReactNode;
  bottomDock: ReactNode;
  bottomSafePadding: number;
  children: ReactNode;
  floatingHeader?: boolean;
  fullBleed?: boolean;
  // floatingHeader=true 时顶栏以透明悬浮层覆盖在主内容上方；默认 false 使顶栏独立占位并由 stage 干净裁切滚动内容。
  header: ReactNode;
  preserveScrollKeys?: string[];
  resetPreservedTrigger?: string;
  scrollEnabled?: boolean;
  scrollKey?: string;
};

const emptyPreserveKeys: string[] = [];

export function MobileScreenShell({
  backgroundLayer,
  bottomDock,
  bottomSafePadding,
  children,
  floatingHeader = false,
  fullBleed = false,
  header,
  preserveScrollKeys = emptyPreserveKeys,
  resetPreservedTrigger,
  scrollEnabled = true,
  scrollKey,
}: Props) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);
  const scrollRef = useRef<ScrollView | null>(null);
  const savedOffsetsRef = useRef<Record<string, number>>({});
  const pendingRestoreKeyRef = useRef<string | null>(null);
  const lastScrollKeyRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (Platform.OS === "web" && typeof document !== "undefined") {
      document.body.style.backgroundColor = palette.canvas;
    }
  }, [palette.canvas]);

  useEffect(() => {
    if (resetPreservedTrigger !== undefined && resetPreservedTrigger !== "settings") {
      savedOffsetsRef.current = {};
      pendingRestoreKeyRef.current = null;
    }
  }, [resetPreservedTrigger]);

  const shouldPreserveCurrent = Boolean(scrollKey && preserveScrollKeys.includes(scrollKey));

  if (scrollKey !== lastScrollKeyRef.current) {
    lastScrollKeyRef.current = scrollKey;
    pendingRestoreKeyRef.current =
      shouldPreserveCurrent && scrollKey && (savedOffsetsRef.current[scrollKey] ?? 0) > 0
        ? scrollKey
        : null;
  }

  const tryRestoreOffset = useCallback(() => {
    const key = pendingRestoreKeyRef.current;
    if (!key || key !== scrollKey) {
      return;
    }
    const targetY = savedOffsetsRef.current[key] ?? 0;
    pendingRestoreKeyRef.current = null;
    if (targetY > 0) {
      scrollRef.current?.scrollTo({ animated: false, y: targetY });
    }
  }, [scrollKey]);

  const scrollToTop = useCallback((animated = true) => {
    if (scrollKey && shouldPreserveCurrent) {
      savedOffsetsRef.current[scrollKey] = 0;
    }
    pendingRestoreKeyRef.current = null;
    scrollRef.current?.scrollTo({ animated, y: 0 });
  }, [scrollKey, shouldPreserveCurrent]);

  const scrollContextValue = useMemo<MobileScrollContextValue>(() => ({ scrollToTop }), [scrollToTop]);
  const showBottomSafeSpacer = !bottomDock && bottomSafePadding > 0;

  return (
    <MobileScrollContext.Provider value={scrollContextValue}>
      <SafeAreaView edges={["left", "right"]} style={styles.safe}>
        {backgroundLayer}
        <KeyboardAvoidingView
          behavior={Platform.OS === "web" ? undefined : "padding"}
          keyboardVerticalOffset={0}
          style={styles.keyboard}
        >
          {floatingHeader ? null : header}
          <View style={styles.stage}>
            {scrollEnabled ? (
              <ScrollView
                key={scrollKey}
                contentContainerStyle={[styles.content, styles.scrollContent]}
                keyboardShouldPersistTaps="handled"
                onContentSizeChange={tryRestoreOffset}
                onLayout={tryRestoreOffset}
                onScroll={
                  shouldPreserveCurrent && scrollKey
                    ? (event) => {
                        savedOffsetsRef.current[scrollKey] = event.nativeEvent.contentOffset.y;
                      }
                    : undefined
                }
                ref={scrollRef}
                scrollEventThrottle={32}
                showsVerticalScrollIndicator={false}
                style={styles.scrollArea}
              >
                {children}
              </ScrollView>
            ) : (
              <View
                style={[
                  styles.content,
                  styles.fixedContent,
                  (fullBleed || floatingHeader) && styles.fullBleedContent,
                ]}
              >
                {children}
              </View>
            )}
            {floatingHeader ? (
              <View pointerEvents="box-none" style={styles.floatingOverlay}>
                {header}
              </View>
            ) : null}
          </View>
          {bottomDock}
          {showBottomSafeSpacer ? (
            <View style={[styles.bottomSafeSpacer, { height: bottomSafePadding }]} />
          ) : null}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </MobileScrollContext.Provider>
  );
}

const makeStyles = ({ palette }: ReturnType<typeof useAppTheme>) =>
  StyleSheet.create({
    safe: {
      backgroundColor: palette.canvas,
      flex: 1,
    },
    keyboard: {
      flex: 1,
    },
    stage: {
      flex: 1,
      minHeight: 0,
      overflow: "hidden",
      position: "relative",
    },
    floatingOverlay: {
      left: 0,
      position: "absolute",
      right: 0,
      top: 0,
      zIndex: 25,
    },
    scrollArea: {
      flex: 1,
    },
    content: {
      gap: space.lg,
      paddingHorizontal: space.xl,
      paddingTop: 10,
    },
    scrollContent: {
      paddingBottom: 20,
    },
    fixedContent: {
      flex: 1,
      minHeight: 0,
    },
    fullBleedContent: {
      paddingHorizontal: 0,
      paddingTop: 0,
    },
    bottomSafeSpacer: {
      backgroundColor: palette.canvas,
      width: "100%",
    },
  });
