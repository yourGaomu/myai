import { useCallback, useState } from "react";

import type { CompactInfo, ModelRouteGroup, ModelSummary, SessionSummary } from "../protocol";

// 统一保存 Session、模型和压缩结果，服务端 SessionSummary 是主要数据来源。
export function useSessionModelState() {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [deletedSessions, setDeletedSessions] = useState<SessionSummary[]>([]);
  const [models, setModels] = useState<ModelSummary[]>([]);
  const [routeGroups, setRouteGroups] = useState<ModelRouteGroup[]>([]);
  const [modelMessage, setModelMessage] = useState("");
  const [modelMessageError, setModelMessageError] = useState(false);
  const [sessionCompacts, setSessionCompacts] = useState<Record<string, CompactInfo>>({});
  const [currentModelID, setCurrentModelID] = useState("");

  const clearSessions = useCallback(() => {
    setSessions([]);
    setDeletedSessions([]);
    setSessionCompacts({});
  }, []);
  const clearModels = useCallback(() => {
    setModels([]);
    setRouteGroups([]);
    setModelMessage("");
    setModelMessageError(false);
    setCurrentModelID("");
  }, []);
  const setSessionCompact = useCallback((sessionID: string, compact: CompactInfo) => {
    if (!sessionID) {
      return;
    }
    setSessionCompacts((current) => ({ ...current, [sessionID]: compact }));
  }, []);

  return {
    clearModels,
    clearSessions,
    currentModelID,
    modelMessage,
    modelMessageError,
    deletedSessions,
    models,
    routeGroups,
    sessionCompacts,
    sessions,
    setCurrentModelID,
    setDeletedSessions,
    setModels,
    setRouteGroups,
    setModelMessage,
    setModelMessageError,
    setSessionCompact,
    setSessions,
  };
}
