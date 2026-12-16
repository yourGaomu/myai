import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Image,
  useWindowDimensions,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { SafeAreaView } from "react-native-safe-area-context";

import { fontFamily, font, radius, weight } from "../../constants/theme";
import { useAppTheme, useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";
import { useReduceMotion } from "../common/MotionEffects";

type Props = {
  bindCode: string;
  bottomInset: number;
  errorMessage: string;
  normalizedRelayURL: string;
  onBindCodeChange: (code: string) => void;
  onPair: () => void;
  onRelayURLChange: (url: string) => void;
  pending: boolean;
  relayURL: string;
  topInset: number;
};

const pairingCodeLength = 8;
const pairingCodePattern = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/;
const cells = Array.from({ length: pairingCodeLength }, (_, index) => index);

// 首次启动 / 未配对时的全屏引导：适应横屏与分屏，带输入弹跳与失败抖动反馈。
export function PairingScreen(props: Props) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);
  const reduceMotion = useReduceMotion();
  const { bindCode, errorMessage, pending } = props;
  const failed = Boolean(errorMessage);
  const { width } = useWindowDimensions();
  const wide = width >= 730;
  const inputRef = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);
  const [custom, setCustom] = useState(false);
  const [editingRelay, setEditingRelay] = useState(false);
  const code = bindCode.trim().toUpperCase();
  const canPair = !pending && Boolean(props.normalizedRelayURL) && (custom ? code.length > 0 : pairingCodePattern.test(code));
  const cursor = Math.min(code.length, pairingCodeLength - 1);

  const cellScales = useRef(cells.map(() => new Animated.Value(1))).current;
  const prevLenRef = useRef(code.length);
  const shakeX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const nextLen = code.length;
    const prevLen = prevLenRef.current;
    prevLenRef.current = nextLen;
    if (nextLen > prevLen && nextLen <= pairingCodeLength && !custom) {
      const idx = nextLen - 1;
      if (Platform.OS !== "web") {
        void Haptics.selectionAsync().catch(() => {});
      }
      if (!reduceMotion && cellScales[idx]) {
        cellScales[idx].setValue(0.84);
        Animated.spring(cellScales[idx], {
          bounciness: 12,
          speed: 24,
          toValue: 1,
          useNativeDriver: true,
        }).start();
      }
    }
  }, [cellScales, code.length, custom, reduceMotion]);

  useEffect(() => {
    if (!failed) return;
    if (Platform.OS !== "web") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
    }
    if (reduceMotion) return;
    shakeX.setValue(0);
    Animated.sequence([
      Animated.timing(shakeX, { duration: 55, toValue: -8, useNativeDriver: true }),
      Animated.timing(shakeX, { duration: 55, toValue: 8, useNativeDriver: true }),
      Animated.timing(shakeX, { duration: 50, toValue: -6, useNativeDriver: true }),
      Animated.timing(shakeX, { duration: 50, toValue: 6, useNativeDriver: true }),
      Animated.timing(shakeX, { duration: 45, toValue: 0, useNativeDriver: true }),
    ]).start();
  }, [failed, reduceMotion, shakeX]);

  return (
    <SafeAreaView edges={["left", "right"]} style={styles.root}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.spread}>
        {wide && (
          <View style={[styles.cover, { marginTop: props.topInset + 16, marginBottom: props.bottomInset + 16 }]}>
            <Image source={require("../../../assets/valley.jpg")} resizeMode="cover" style={styles.landscape} />
            <View style={[styles.brand, { top: 30 }]}>
              <Image style={styles.mark} source={require("../../../assets/tablet-icon.png")} />
              <Text style={styles.wordmark}>MyAI</Text><Text style={styles.suffix}>Tablet</Text>
            </View>
          </View>
        )}
        <ScrollView style={styles.formPane} contentContainerStyle={[styles.content, {
          paddingBottom: props.bottomInset + 16, paddingTop: props.topInset + 16,
        }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={styles.form}>
            {!wide && <Image style={styles.mark} source={require("../../../assets/tablet-icon.png")} />}
            <Text accessibilityRole="header" style={styles.title}>连接你的电脑</Text>
            <Text style={styles.sub}>启动电脑上的 MyAI Agent，输入终端配对码。</Text>
            <View style={styles.labelRow}>
              <Text style={styles.label}>{custom ? "自定义配对码" : "8 位字母数字配对码"}</Text>
              <Pressable accessibilityRole="button" disabled={pending} onPress={() => {
                setCustom(!custom);
                props.onBindCodeChange("");
              }} style={styles.textBtn}>
                <Text style={styles.link}>{custom ? "使用 8 位配对码" : "使用自定义码"}</Text>
              </Pressable>
            </View>
            {custom ? (
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={(value) => props.onBindCodeChange(value.replace(/[\s-]/g, "").toUpperCase())}
                placeholder="自定义配对码"
                accessibilityLabel="自定义配对码"
                editable={!pending}
                onSubmitEditing={() => { if (canPair) props.onPair(); }}
                placeholderTextColor={palette.ink4}
                style={styles.customInput}
                value={bindCode}
              />
            ) : (
              <Animated.View style={[styles.otpWrap, { transform: [{ translateX: shakeX }] }]}>
                <Pressable onPress={() => inputRef.current?.focus()} style={styles.otp}>
                  {cells.map((index) => {
                    const char = code[index] || "";
                    const isCursor = focused && index === cursor && code.length < pairingCodeLength;
                    return (
                      <Animated.View
                        key={index}
                        style={[
                          styles.cell,
                          Boolean(char) && styles.cellFilled,
                          isCursor && styles.cellActive,
                          { transform: [{ scale: cellScales[index] }] },
                        ]}
                      >
                        <Text style={[styles.cellText, Boolean(char) && styles.cellTextFilled]}>{char || (isCursor ? "│" : "·")}</Text>
                      </Animated.View>
                    );
                  })}
                  <TextInput
                    autoComplete="one-time-code"
                    accessibilityLabel="8 位字母数字配对码"
                    editable={!pending}
                    onSubmitEditing={() => { if (canPair) props.onPair(); }}
                    caretHidden
                    keyboardType="default"
                    maxLength={pairingCodeLength}
                    onBlur={() => setFocused(false)}
                    onChangeText={(value) => props.onBindCodeChange(value.replace(/[\s-]/g, "").toUpperCase().slice(0, pairingCodeLength))}
                    onFocus={() => setFocused(true)}
                    ref={inputRef}
                    style={styles.hiddenInput}
                    textContentType="oneTimeCode"
                    value={code}
                  />
                </Pressable>
              </Animated.View>
            )}
            {failed && <Text accessibilityLiveRegion="polite" style={styles.error}>{errorMessage}</Text>}
            <Pressable accessibilityRole="button" accessibilityState={{disabled: !canPair, busy: pending}}
              disabled={!canPair} onPress={props.onPair}
              style={({pressed}) => [styles.button, !canPair && !pending && styles.disabled, pressed && styles.pressed]}>
              {pending && <ActivityIndicator color={palette.inkInverse} size="small" />}
              <Text style={[styles.buttonText, !canPair && !pending && styles.disabledText]}>{pending ? "正在配对…" : "配对并连接"}</Text>
              {!pending && <Feather name="arrow-right" size={18} color={canPair ? palette.inkInverse : palette.ink3} />}
            </Pressable>
            <View style={styles.relay}>
              <Feather color={palette.ink3} name="server" size={16} />
              {editingRelay ? (
                <TextInput autoCapitalize="none" autoCorrect={false} autoFocus keyboardType="url" editable={!pending}
                  accessibilityLabel="中继地址" onChangeText={props.onRelayURLChange}
                  onSubmitEditing={() => { if (props.normalizedRelayURL) setEditingRelay(false); }}
                  placeholder="https://relay.example.com" placeholderTextColor={palette.ink4}
                  style={styles.relayInput} value={props.relayURL} />
              ) : (
                <Text numberOfLines={1} style={styles.relayText}>{props.normalizedRelayURL.replace(/^[a-z]+:\/\//i, "") || "未设置中继"}</Text>
              )}
              <Pressable accessibilityRole="button" style={styles.textBtn} disabled={pending || (editingRelay && !props.normalizedRelayURL)} onPress={() => setEditingRelay(!editingRelay)}>
                <Text style={styles.link}>{editingRelay ? "完成" : "修改中继"}</Text>
              </Pressable>
            </View>
            {editingRelay && !props.normalizedRelayURL && <Text style={styles.error}>请输入有效的中继地址。</Text>}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const makeStyles = ({ palette }: AppTheme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: palette.canvas },
  spread: { flexDirection: "row", flex: 1 },
  cover: { width: "46%", overflow: "hidden", margin: 16, marginRight: 0, borderRadius: 26, backgroundColor: "#C9E0DB" },
  landscape: { ...StyleSheet.absoluteFill, height: "100%", width: "100%" },
  brand: { flexDirection: "row", alignItems: "center", left: 32, position: "absolute" },
  mark: { width: 40, height: 40, borderRadius: 12 },
  wordmark: { color: "#18392E", fontSize: 24, fontWeight: weight.bold, marginLeft: 10, letterSpacing: -0.9 },
  suffix: { color: "#325247", fontSize: 18, marginTop: 3, marginLeft: 7 },
  formPane: { flex: 1, minWidth: 0 },
  content: { alignItems: "center", flexGrow: 1, justifyContent: "center", paddingHorizontal: 28 },
  form: { maxWidth: 396, width: "100%" },
  title: { color: palette.ink1, fontSize: 32, fontWeight: weight.bold, letterSpacing: -1, marginTop: 18 },
  sub: { color: palette.ink2, fontSize: font.body, lineHeight: 24, marginTop: 12 },
  labelRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginTop: 28, marginBottom: 4 },
  label: { color: palette.ink1, fontSize: font.label, fontWeight: weight.semibold },
  textBtn: { minHeight: 44, justifyContent: "center" },
  link: { color: palette.brandLight, fontSize: font.label, fontWeight: weight.medium },
  otpWrap: { width: "100%" },
  otp: { flexDirection: "row", gap: 9 },
  cell: { alignItems: "center", justifyContent: "center", flex: 1, height: 62, backgroundColor: palette.surface1, borderColor: palette.hairlineStrong, borderWidth: 1, borderRadius: radius.md },
  cellFilled: { backgroundColor: palette.brandWash, borderColor: palette.brandDeep },
  cellActive: { borderColor: palette.brand, borderWidth: 2 },
  cellText: { fontSize: 24, fontFamily: fontFamily.mono, fontWeight: weight.semibold, color: palette.ink4 },
  cellTextFilled: { color: palette.brandLight },
  hiddenInput: { ...StyleSheet.absoluteFill, color: palette.transparent, opacity: 0.02 },
  customInput: { width: "100%", height: 62, paddingHorizontal: 18, fontSize: 18, color: palette.ink1, backgroundColor: palette.surface1, borderColor: palette.hairlineStrong, borderWidth: 1, borderRadius: radius.md },
  error: { color: palette.err, fontSize: font.label, lineHeight: 20, marginTop: 10 },
  button: { alignItems: "center", flexDirection: "row", justifyContent: "center", backgroundColor: palette.brand, borderRadius: radius.md, height: 54, marginTop: 24, gap: 12 },
  buttonText: { color: palette.inkInverse, fontSize: font.bodyLg, fontWeight: weight.semibold },
  disabled: { backgroundColor: palette.surface3 },
  disabledText: { color: palette.ink3 },
  pressed: { opacity: 0.82 },
  relay: { alignItems: "center", flexDirection: "row", gap: 8, marginTop: 32, paddingTop: 10, borderTopWidth: 1, borderColor: palette.hairline },
  relayInput: { minWidth: 0, flex: 1, height: 44, fontSize: font.label, color: palette.ink1, paddingHorizontal: 8, borderRadius: radius.sm, backgroundColor: palette.surface1, borderColor: palette.brandDeep, borderWidth: 1 },
  relayText: { color: palette.ink2, flex: 1, fontSize: font.label },
});
