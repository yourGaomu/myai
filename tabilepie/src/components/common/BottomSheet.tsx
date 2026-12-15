import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Modal, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { radius } from "../../constants/theme";
import { useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";
import { useReduceMotion } from "./MotionEffects";

type Props = {
  accessibilityLabel: string;
  children: ReactNode;
  onDismiss: () => void;
  visible: boolean;
};

const hiddenOffset = 640;

// 底部弹层：遮罩淡入，面板从底部滑入；支持打断衔接与减弱动态。
export function BottomSheet({ accessibilityLabel, children, onDismiss, visible }: Props) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const centered = width - insets.left - insets.right >= 640;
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

  const bottomPad = centered ? 22 : Math.max(insets.bottom, Platform.OS === "android" ? 16 : 12) + 10;
  const translateY = centered ? offset.interpolate({ inputRange: [0, hiddenOffset], outputRange: [0, 22] }) : offset;
  const maxHeight = centered ? Math.max(100, height - insets.top - insets.bottom - 48) : height * 0.86;

  return (
    <Modal
      animationType="none"
      navigationBarTranslucent
      onRequestClose={onDismiss}
      statusBarTranslucent
      transparent
      visible
    >
      <View style={[styles.root, centered && styles.center, centered && {
        paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left + 24, paddingRight: insets.right + 24,
      }]}>
        <Animated.View style={[styles.scrim, { opacity: fade }]}>
          <Pressable accessibilityLabel="收起" onPress={onDismiss} style={StyleSheet.absoluteFill} />
        </Animated.View>
        <Animated.View
          accessibilityLabel={accessibilityLabel}
          accessibilityViewIsModal
          style={[styles.sheet, centered && styles.dialog, { maxHeight, transform: [{ translateY }] }, centered && { opacity: fade }]}
        >
          {!centered && <View style={styles.grabber} />}
          <ScrollView
            bounces={false}
            contentContainerStyle={{ paddingBottom: bottomPad }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.scroll}
          >
            {children}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const makeStyles = ({ palette, shadow }: AppTheme) =>
  StyleSheet.create({
    root: {
      flex: 1,
      justifyContent: "flex-end",
    },
    center: { alignItems: "center", justifyContent: "center" },
    dialog: { width: "100%", maxWidth: 580, borderRadius: radius.sheet, borderBottomWidth: 1, paddingTop: 20 },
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
  });
