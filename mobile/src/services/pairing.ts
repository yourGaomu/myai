import { fetch as expoFetch } from "expo/fetch";

import { clientName } from "../utils/relay";
import { normalizeRelayUrl, readPairingResponse, type RelayPairing } from "../utils/relayPairing";

const pairTimeoutMs = 10000;

export async function pairWithRelay(relayURL: string, bindCode: string, signal: AbortSignal) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  const timeoutID = setTimeout(cancel, pairTimeoutMs);
  try {
    const response = await fetch(`${relayURL}/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bind_code: bindCode, client_name: clientName() }),
      signal: controller.signal,
      redirect: "error",
    });
    // Some native fetch implementations follow redirects despite the option.
    if (response.url && normalizeRelayUrl(response.url) !== `${relayURL}/pair`) {
      throw new Error("配对请求被重定向，请使用中继的实际配对地址。");
    }
    if (!response.ok) {
      if (response.status === 429) throw new Error("配对尝试过多，请稍后重试。");
      if (response.status === 404) throw new Error("配对码无效、已使用或已过期。");
      throw new Error(`配对请求失败（HTTP ${response.status}）。`);
    }
    return readPairingResponse(await response.json());
  } catch (error) {
    if (controller.signal.aborted && !signal.aborted) throw new Error("配对超时，请检查中继地址和网络。");
    if (error instanceof TypeError) throw new Error("无法连接配对服务，请检查中继地址和网络。");
    throw error;
  } finally {
    signal.removeEventListener("abort", cancel);
    clearTimeout(timeoutID);
  }
}

export type RelayAuthorizationInfo = {
  id: string;
  user_id: string;
  device_id: string;
  client_name: string;
  role: "admin" | "device";
  current: boolean;
  last_seen_at: string;
  expires_at: string;
};

function authorizationURL(relayURL: string, userID: string, deviceID: string, clientToken: string) {
  if (!clientToken || !userID || !deviceID || !relayURL.startsWith("https://") || normalizeRelayUrl(relayURL) !== relayURL) {
    throw new Error("Authorization request requires an HTTPS pairing");
  }
  const query = `user_id=${encodeURIComponent(userID)}&device_id=${encodeURIComponent(deviceID)}`;
  return `${relayURL}/authorizations?${query}`;
}

export async function fetchClientAuthorizations(
  pairing: Pick<RelayPairing, "relayURL" | "userID" | "deviceID" | "clientToken">,
  signal: AbortSignal,
): Promise<RelayAuthorizationInfo[]> {
  const url = authorizationURL(pairing.relayURL, pairing.userID, pairing.deviceID, pairing.clientToken);
  const response = await expoFetch(url, {
    headers: { Authorization: `Bearer ${pairing.clientToken}`, Accept: "application/json" },
    credentials: "omit", redirect: "error", signal,
  });
  if (!response.ok || response.redirected || response.url !== url) throw new Error("Authorization lookup failed");
  const data = await response.json() as { authorizations?: unknown[] } | null;
  return Array.isArray(data?.authorizations) ? data.authorizations.filter((raw): raw is RelayAuthorizationInfo => {
    const entry = raw as Partial<RelayAuthorizationInfo> | null;
    return Boolean(entry && typeof entry.id === "string" && entry.user_id === pairing.userID &&
      entry.device_id === pairing.deviceID && (entry.role === "admin" || entry.role === "device") && typeof entry.current === "boolean");
  }) : [];
}

export async function createPairingInvite(
  pairing: Pick<RelayPairing, "relayURL" | "userID" | "deviceID" | "clientToken">,
  signal: AbortSignal,
  role: "admin" | "device" = "device",
): Promise<{ bindCode: string; expiresAt: string }> {
  const base = authorizationURL(pairing.relayURL, pairing.userID, pairing.deviceID, pairing.clientToken).split("/authorizations?")[0];
  const url = `${base}/pairing/invites`;
  const response = await expoFetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${pairing.clientToken}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ user_id: pairing.userID, device_id: pairing.deviceID, client_name: clientName(), role }),
    credentials: "omit", redirect: "error", signal,
  });
  if (!response.ok || response.redirected || response.url !== url) {
    if (response.status === 403) throw new Error("此设备没有添加其他设备的权限。");
    if (response.status === 409) throw new Error("电脑端 Agent 当前离线，连接后再试。");
    throw new Error(`生成配对码失败（HTTP ${response.status}）。`);
  }
  const data = await response.json() as { bind_code?: unknown; expires_at?: unknown };
  if (typeof data.bind_code !== "string" || typeof data.expires_at !== "string") throw new Error("Relay 返回的配对码无效。");
  return { bindCode: data.bind_code, expiresAt: data.expires_at };
}

export async function revokePairingAuthorization(
  pairing: Pick<RelayPairing, "relayURL" | "userID" | "deviceID" | "clientToken">,
  authorizationID: string,
  signal: AbortSignal,
): Promise<void> {
  const base = authorizationURL(pairing.relayURL, pairing.userID, pairing.deviceID, pairing.clientToken).split("/authorizations?")[0];
  const url = `${base}/authorizations/revoke`;
  const response = await expoFetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${pairing.clientToken}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ id: authorizationID, user_id: pairing.userID, device_id: pairing.deviceID }),
    credentials: "omit", redirect: "error", signal,
  });
  if (!response.ok || response.redirected || response.url !== url) {
    if (response.status === 409) throw new Error("不能撤销最后一台管理员设备。");
    throw new Error(`撤销设备授权失败（HTTP ${response.status}）。`);
  }
}

export async function fetchOwnAuthorizationID(
  pairing: Pick<RelayPairing, "relayURL" | "userID" | "deviceID" | "clientToken">,
  signal: AbortSignal,
): Promise<string> {
  const entries = await fetchClientAuthorizations(pairing, signal);
  const current = entries.filter((entry) => entry.current);
  const entry = current[0];
  if (current.length !== 1 || !entry || entry.id === pairing.clientToken ||
      !(/^[a-f0-9]{64}$/.test(entry.id) || /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(entry.id))) {
    throw new Error("Authorization ID not found");
  }
  return entry.id;
}
