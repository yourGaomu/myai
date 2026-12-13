import { useCallback, useState } from "react";

import type {
  KnowledgeBase,
  KnowledgeCatalogResultPayload,
  KnowledgeDocument,
  KnowledgeDocumentListResultPayload,
  KnowledgeIndexProfile,
  KnowledgeIndexingJob,
  KnowledgeProfileListResultPayload,
  KnowledgeSearchPreviewResultPayload,
  RAGSettings,
} from "../protocol";

export function useKnowledgeState() {
  const [categories, setCategories] = useState<KnowledgeCatalogResultPayload["categories"]>([]);
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBase[]>([]);
  const [documentsByBase, setDocumentsByBase] = useState<Record<string, KnowledgeDocument[]>>({});
  const [jobsByBase, setJobsByBase] = useState<Record<string, KnowledgeIndexingJob[]>>({});
  const [profiles, setProfiles] = useState<KnowledgeIndexProfile[]>([]);
  const [searchResult, setSearchResult] = useState<KnowledgeSearchPreviewResultPayload | null>(null);
  const [selectedKnowledgeBaseID, setSelectedKnowledgeBaseID] = useState("");
  const [message, setMessage] = useState("");
  const [readOnly, setReadOnly] = useState(false);
  const [documentCatalog, setDocumentCatalog] = useState(false);
  const [documentCursors, setDocumentCursors] = useState<Record<string, string>>({});

  const applyCatalog = useCallback((payload?: KnowledgeCatalogResultPayload) => {
    if (!payload) return;
    setCategories(payload.categories || []);
    setKnowledgeBases(payload.knowledge_bases || []);
    setReadOnly(Boolean(payload.read_only));
    setDocumentCatalog(Boolean(payload.document_catalog));
    setSelectedKnowledgeBaseID((current) => current && !(payload.knowledge_bases || []).some((base) => base.id === current) ? "" : current);
    setMessage(payload.message || "");
  }, []);

  const applyDocuments = useCallback((payload?: KnowledgeDocumentListResultPayload) => {
    if (!payload?.knowledge_base_id) return;
    setDocumentsByBase((current) => {
      const prior = payload.cursor ? current[payload.knowledge_base_id] || [] : [];
      const documents = new Map(prior.map((item) => [item.id, item]));
      for (const item of payload.documents || []) documents.set(item.id, item);
      return { ...current, [payload.knowledge_base_id]: [...documents.values()] };
    });
    setDocumentCursors((current) => ({ ...current, [payload.knowledge_base_id]: payload.next_cursor || "" }));
    setJobsByBase((current) => ({ ...current, [payload.knowledge_base_id]: payload.jobs || [] }));
    setMessage(payload.message || "");
  }, []);

  const applyProfiles = useCallback((payload?: KnowledgeProfileListResultPayload) => {
    setProfiles(payload?.profiles || []);
  }, []);

  const applySearchResult = useCallback((payload?: KnowledgeSearchPreviewResultPayload) => {
    setSearchResult(payload || null);
  }, []);

  const clearKnowledge = useCallback(() => {
    setCategories([]);
    setKnowledgeBases([]);
    setDocumentsByBase({});
    setJobsByBase({});
    setProfiles([]);
    setSearchResult(null);
    setReadOnly(false);
    setDocumentCatalog(false);
    setDocumentCursors({});
    setMessage("");
  }, []);

  const activeRAGSettings = (sessionRAG?: RAGSettings): RAGSettings => ({
    mode: sessionRAG?.mode || "auto",
    knowledge_base_ids: sessionRAG?.knowledge_base_ids || [],
    category_ids: sessionRAG?.category_ids || [],
    top_k: sessionRAG?.top_k || 8,
  });

  return {
    activeRAGSettings,
    applyCatalog,
    applyDocuments,
    applyProfiles,
    applySearchResult,
    categories,
    clearKnowledge,
    documentsByBase,
    documentCatalog,
    documentCursors,
    readOnly,
    jobsByBase,
    knowledgeBases,
    message,
    profiles,
    searchResult,
    selectedKnowledgeBaseID,
    setMessage,
    setSelectedKnowledgeBaseID,
  };
}
