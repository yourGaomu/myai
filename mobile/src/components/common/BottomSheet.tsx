import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { androidBottomInsetFallback } from "../../constants/app";
import { radius } from "../../constants/theme";
import { useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";
import { useReduceMotion } from "./MotionEffects";
import { OverlayModal } from "./OverlayPortal";

type Props = {
  accessibilityLabel: string;
  children: ReactNode;
  footer?: ReactNode;
  onDismiss: () => void;
  visible: boolean;
};

const hiddenOffset = 640;

// 底部弹层：遮罩淡入，面板从底部滑入；支持打断衔接与减弱动态。
export function BottomSheet({ accessibilityLabel, children, footer, onDismiss, visible }: Props) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const [mounted, setMounted] = useState(visible);
  const mountedRef = useRef(visible);
  const fade = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const offset = useRef(new Animated.Value(visible ? 0 : hiddenOffset)).current;

  useEffect(() => {
    fade.stopAnimation();
    offset.stopAnimation();
    if (visible) {
      if (!mountedRef.current) {
        mountedRef.current = true;
        setMounted(true);
        fade.setValue(reduceMotion ? 1 : 0);
        offset.setValue(reduceMotion ? 0 : hiddenOffset);
      } else if (reduceMotion) {
        fade.setValue(1);
        offset.setValue(0);
      }
      if (reduceMotion) {
        return;
      }
      Animated.parallel([
        Animated.timing(fade, { duration: 200, easing: Easing.out(Easing.quad), toValue: 1, useNativeDriver: true }),
        Animated.spring(offset, { bounciness: 0, speed: 16, toValue: 0, useNativeDriver: true }),
      ]).start();
      return;
    }
    if (!mountedRef.current) {
      return;
    }
    if (reduceMotion) {
      mountedRef.current = false;
      setMounted(false);
      return;
    }
    Animated.parallel([
      Animated.timing(fade, { duration: 160, easing: Easing.in(Easing.quad), toValue: 0, useNativeDriver: true }),
      Animated.timing(offset, { duration: 180, easing: Easing.in(Easing.quad), toValue: hiddenOffset, useNativeDriver: true }),
    ]).start(({ finished }) => {
      if (finished) {
        mountedRef.current = false;
        setMounted(false);
      }
    });
  }, [fade, offset, reduceMotion, visible]);

  if (!mounted) {
    return null;
  }

  const navSafeBottom = Math.max(insets.bottom, Platform.OS === "android" ? androidBottomInsetFallback : 12);

  return (
    <OverlayModal onRequestClose={onDismiss} visible={mounted}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "web" ? undefined : "padding"}
        style={styles.root}
      >
        <Animated.View style={[styles.scrim, { opacity: fade }]}>
          <Pressable accessibilityLabel="收起" onPress={onDismiss} style={StyleSheet.absoluteFill} />
        </Animated.View>
        <Animated.View
          accessibilityLabel={accessibilityLabel}
          accessibilityViewIsModal
          style={[
            styles.sheet,
            {
              maxHeight: height * 0.86,
              paddingBottom: navSafeBottom,
              transform: [{ translateY: offset }],
            },
          ]}
        >
          <View style={styles.grabber} />
          <ScrollView
            bounces={false}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.scroll}
          >
            {children}
          </ScrollView>
          {footer ? <View style={styles.footer}>{footer}</View> : null}
        </Animated.View>
      </KeyboardAvoidingView>
    </OverlayModal>
  );
}

const makeStyles = ({ palette, shadow }: AppTheme) =>
  StyleSheet.create({
    root: {
      flex: 1,
      justifyContent: "flex-end",
    },
    scrim: {
      ...StyleSheet.absoluteFill,
      backgroundColor: palette.scrim,
    },
    sheet: {
      backgroundColor: palette.surface2,
      borderColor: palette.hairline,
      borderTopLeftRadius: radius.sheet,
      borderTopRightRadius: radius.sheet,
      borderWidth: 1,
      borderBottomWidth: 0,
      paddingTop: 10,
      ...shadow.float,
    },
    grabber: {
      alignSelf: "center",
      backgroundColor: palette.hairlineStrong,
      borderRadius: radius.pill,
      height: 4,
      marginBottom: 10,
      width: 38,
    },
    scroll: {
      paddingHorizontal: 18,
    },
    scrollContent: {
      paddingBottom: 14,
    },
    footer: {
      backgroundColor: palette.surface2,
      borderTopColor: palette.hairline,
      borderTopWidth: 1,
      paddingHorizontal: 18,
      paddingTop: 12,
    },
  });
