import { useCallback, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { StartupLoadingOverlay } from "./src/components/startup/StartupLoadingOverlay";
import { MotionProvider } from "./src/hooks/useMotionConfig";
import { WallpaperProvider } from "./src/hooks/useWallpaperConfig";
import { TabletAppScreen } from "./src/screens";
import { ThemeProvider } from "./src/theme/ThemeProvider";

export default function App() {
  const [startupVisible, setStartupVisible] = useState(true);
  const finishStartup = useCallback(() => setStartupVisible(false), []);

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <WallpaperProvider>
          <MotionProvider>
            <TabletAppScreen />
            <StartupLoadingOverlay onDone={finishStartup} visible={startupVisible} />
          </MotionProvider>
        </WallpaperProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
