import { useEffect, type ReactNode } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ReadingWidthContext } from "../theme/ReadingWidthContext";
import { space } from "../constants/theme";
import { useAppTheme, useThemedStyles } from "../theme/ThemeProvider";

type Props = {
  backgroundLayer?: ReactNode;
  bottomDock: ReactNode;
  children: ReactNode;
  header: ReactNode;
  scrollEnabled: boolean;
  scrollKey?: string;
  navigation: ReactNode;
  inspector: ReactNode;
  chat: boolean;
  mainWidth: number;
};

// Keep the same chat tree mounted while the side panes open, close or resize.
export function TabletScreenShell({
  backgroundLayer, bottomDock, children, header, navigation, inspector, chat, mainWidth, scrollEnabled, scrollKey,
}: Props) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(makeStyles);
  useEffect(() => {
    if (Platform.OS === "web" && typeof document !== "undefined") document.body.style.backgroundColor = palette.canvas;
  }, [palette.canvas]);

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.spread}>
        {navigation}
        <View style={styles.main}>
          {backgroundLayer}
          {header}
          {scrollEnabled ? (
            <ScrollView key={scrollKey} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false} style={styles.main}>
              {children}
            </ScrollView>
          ) : (
            <View style={[styles.main, chat && styles.reading]}>
              <ReadingWidthContext value={chat ? Math.min(mainWidth, 880) : undefined}>
                {children}
              </ReadingWidthContext>
            </View>
          )}
          <View style={chat && styles.reading}>{bottomDock}</View>
        </View>
        {inspector}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const makeStyles = ({ palette }: ReturnType<typeof useAppTheme>) => StyleSheet.create({
  safe: { backgroundColor: palette.canvas, flex: 1 },
  spread: { flex: 1, minHeight: 0, flexDirection: "row" },
  main: { flex: 1, minHeight: 0, minWidth: 0, position: "relative" },
  reading: { alignSelf: "center", width: "100%", maxWidth: 880 },
  content: { alignSelf: "center", width: "100%", maxWidth: 1152, gap: space.lg, paddingHorizontal: space.xxl, paddingVertical: 20 },
});
