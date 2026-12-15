import { Platform } from "react-native";

export { websocketURL } from "./relayPairing";

export function clientName() {
  return `MyAI Tablet · ${Platform.OS}`;
}
