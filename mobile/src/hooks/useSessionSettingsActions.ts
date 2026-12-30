import { useCallback, type RefObject } from "react";

import type { GenerationSettings, RelayMessage, TokenUsage } from "../protocol";
import type { PendingAction, SessionAgentMode, SessionPermissionMode } from "../types/app";
import { newRequestID } from "../utils/ids";

type SendEnvelope = (type: RelayMessage["type"], overrides?: Partial<RelayMessage>) => boolean;

type Args = {
  activeRequestIDRef: RefObject<string>;
  isSessionBusy: (sessionID: string) => boolean;
  sessionIDRef: RefObject<string>;
  requestSessionMapRef: RefObject<Record<string, string>>;
  resetActiveAssistant: (sessionID: string) => void;
  sendEnvelope: SendEnvelope;
  sessionID: string;
  setSessionLastUsage: (sessionID: string, usage: TokenUsage | null) => void;
  setSessionPendingRequest: (sessionID: string, requestID: string) => void;
  startPending: (action: PendingAction) => void;
  stopPending: (action: PendingAction) => void;
};

// 封装会话级命令。每个动作只负责发送协议和维护 pending，最终 Session 状态由服务端响应回填。
export function useSessionSettingsActions({
  activeRequestIDRef,
  isSessionBusy,
  sessionIDRef,
  requestSessionMapRef,
  resetActiveAssistant,
  sendEnvelope,
  sessionID,
  setSessionLastUsage,
  setSessionPendingRequest,
  startPending,
  stopPending,
}: Args) {
  const setPermissionMode = useCallback(
    (mode: SessionPermissionMode) => {
      const targetSessionID = sessionID.trim();
      if (!targetSessionID || !mode) {
        return;
      }

      startPending("settings");
      if (!sendEnvelope("session_permission_set", {
        request_id: newRequestID(),
        session_id: targetSessionID,
        payload: { session_id: targetSessionID, mode },
      })) {
        stopPending("settings");
      }
    },
    [sendEnvelope, sessionID, startPending, stopPending],
  );

  const setAgentMode = useCallback(
    (mode: SessionAgentMode) => {
      const targetSessionID = sessionID.trim();
      if (!targetSessionID || !mode) {
        return;
      }

      // 不直接修改本地 mode；等待 session_mode_set_result，保证刷新后仍与服务端一致。
      startPending("settings");
      if (!sendEnvelope("session_mode_set", {
        request_id: newRequestID(),
        session_id: targetSessionID,
        payload: { session_id: targetSessionID, mode },
      })) {
        stopPending("settings");
      }
    },
    [sendEnvelope, sessionID, startPending, stopPending],
  );

  const setContextWindowK = useCallback(
    (windowK: number) => {
      const targetSessionID = sessionID.trim();
      if (!targetSessionID || !windowK) {
        return;
      }

      startPending("settings");
      if (!sendEnvelope("session_context_set", {
        request_id: newRequestID(),
        session_id: targetSessionID,
        payload: { session_id: targetSessionID, window_k: windowK },
      })) {
        stopPending("settings");
      }
    },
    [sendEnvelope, sessionID, startPending, stopPending],
  );

  const requestGenerationPreferences = useCallback(() => {
    const targetSessionID = sessionID.trim();
    if (!targetSessionID) {
      return;
    }

    startPending("generation");
    if (!sendEnvelope("session_generation_query", {
      request_id: newRequestID(),
      session_id: targetSessionID,
      payload: { session_id: targetSessionID },
    })) {
      stopPending("generation");
    }
  }, [sendEnvelope, sessionID, startPending, stopPending]);

  const setGenerationSettings = useCallback((settings: GenerationSettings) => {
    const targetSessionID = sessionID.trim();
    if (!targetSessionID) {
      return;
    }

    startPending("generation");
    if (!sendEnvelope("session_generation_set", {
      request_id: newRequestID(),
      session_id: targetSessionID,
      payload: { session_id: targetSessionID, settings },
    })) {
      stopPending("generation");
    }
  }, [sendEnvelope, sessionID, startPending, stopPending]);

  const setReasoningLevel = useCallback((level: string | null) => {
    const targetSessionID = sessionID.trim();
    if (!targetSessionID) {
      return;
    }

    startPending("generation");
    if (!sendEnvelope("session_generation_set", {
      request_id: newRequestID(),
      session_id: targetSessionID,
      payload: {
        session_id: targetSessionID,
        preserve_numeric_overrides: true,
        settings: {
          temperature: null,
          top_p: null,
          max_output_tokens: null,
          reasoning_level: level,
        },
      },
    })) {
      stopPending("generation");
    }
  }, [sendEnvelope, sessionID, startPending, stopPending]);

  const setStyleInstruction = useCallback((styleInstruction: string) => {
    const targetSessionID = sessionID.trim();
    if (!targetSessionID) {
      return;
    }

    startPending("generation");
    if (!sendEnvelope("session_style_set", {
      request_id: newRequestID(),
      session_id: targetSessionID,
      payload: { session_id: targetSessionID, style_instruction: styleInstruction },
    })) {
      stopPending("generation");
    }
  }, [sendEnvelope, sessionID, startPending, stopPending]);

  const compactSession = useCallback(() => {
    const targetSessionID = sessionID.trim();
    if (!targetSessionID) {
      return;
    }

    startPending("settings");
    if (!sendEnvelope("session_compact", {
      request_id: newRequestID(),
      session_id: targetSessionID,
      payload: { session_id: targetSessionID },
    })) {
      stopPending("settings");
    }
  }, [sendEnvelope, sessionID, startPending, stopPending]);

  const executePlan = useCallback(() => {
    const targetSessionID = sessionID.trim();
    if (!targetSessionID || sessionIDRef.current !== targetSessionID || isSessionBusy(targetSessionID)) return;

    const requestID = newRequestID();
    if (!sendEnvelope("session_plan_execute", {
      request_id: requestID,
      session_id: targetSessionID,
      payload: { session_id: targetSessionID },
    })) return;

    activeRequestIDRef.current = requestID;
    requestSessionMapRef.current[requestID] = targetSessionID;
    resetActiveAssistant(targetSessionID);
    setSessionLastUsage(targetSessionID, null);
    setSessionPendingRequest(targetSessionID, requestID);
    startPending("plan");
  }, [
    activeRequestIDRef, isSessionBusy, requestSessionMapRef, resetActiveAssistant, sendEnvelope,
    sessionID, sessionIDRef, setSessionLastUsage, setSessionPendingRequest, startPending,
  ]);

  return {
    compactSession,
    executePlan,
    requestGenerationPreferences,
    setAgentMode,
    setContextWindowK,
    setGenerationSettings,
    setPermissionMode,
    setReasoningLevel,
    setStyleInstruction,
  };
}
