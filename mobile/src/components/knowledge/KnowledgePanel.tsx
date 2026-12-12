import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Feather } from "@expo/vector-icons";

import type {
  KnowledgeBase,
  KnowledgeCategory,
  KnowledgeDocument,
  KnowledgeIndexProfile,
  KnowledgeIndexingJob,
  KnowledgeSearchPreviewResultPayload,
  RAGSettings,
  SessionSummary,
} from "../../protocol";
import type { DocumentImportStatus, KnowledgeBaseChanges } from "../../types/knowledge";
import type { ButtonFeedback } from "../../types/ui";
import { ButtonContent } from "../common/ButtonContent";
import { ResponsiveFormModal } from "../common/ResponsiveFormModal";
import { radius, weight } from "../../constants/theme";
import { useAppTheme, useThemedStyles, type AppTheme } from "../../theme/ThemeProvider";

export type KnowledgePanelProps = {
  readOnly: boolean;
  documentCatalog: boolean;
  documentCursor: string;
  onReadCitation: (hit: import("../../protocol").KnowledgeCitation) => void;
  activeSession?: SessionSummary;
  buttonFeedback: ButtonFeedback;
  categories: KnowledgeCategory[];
  documentImportStatus: DocumentImportStatus | null;
  documents: KnowledgeDocument[];
  jobs: KnowledgeIndexingJob[];
  knowledgeBases: KnowledgeBase[];
  message: string;
  onCreateCategory: (name: string, parentID?: string) => boolean;
  onCreateKnowledgeBase: (name: string, categoryID?: string, profileID?: string) => boolean;
  onDeleteCategory: (categoryID: string, recursive?: boolean) => boolean;
  onDeleteDocument: (knowledgeBaseID: string, documentID: string) => void;
  onDeleteKnowledgeBase: (knowledgeBaseID: string) => boolean;
  onDismissDocumentImport: () => void;
  onInsertReference?: (snippet: string) => void;
  onMoveCategory: (categoryID: string, parentID?: string) => boolean;
  onReconcileDocumentImport: () => boolean;
  onRefresh: () => void;
  onRefreshDocuments: (query?: string, cursor?: string) => void;
  onRetryDocument: (knowledgeBaseID: string, jobID: string) => void;
  onSearch: (query: string, settings?: RAGSettings) => boolean;
  onSelectKnowledgeBase: (knowledgeBaseID: string) => void;
  onSetRAG: (settings: RAGSettings) => boolean;
  onUpdateKnowledgeBase: (base: KnowledgeBase, changes: KnowledgeBaseChanges) => boolean;
  onUploadDocument: (knowledgeBaseID: string, knowledgeBaseName?: string) => void;
  onCancelUpload: () => void;
  uploadingDocument: boolean;
  pendingKnowledge: boolean;
  pendingSettings: boolean;
  profiles: KnowledgeIndexProfile[];
  searchResult: KnowledgeSearchPreviewResultPayload | null;
};

type DetailTab = "search" | "config";

export function KnowledgePanel({
  readOnly,
  documentCatalog,
  documentCursor,
  onReadCitation,
  activeSession,
  buttonFeedback,
  categories,
  documentImportStatus,
  documents,
  jobs,
  knowledgeBases,
  message,
  onCreateCategory,
  onCreateKnowledgeBase,
  onDeleteCategory,
  onDeleteDocument,
  onDeleteKnowledgeBase,
  onDismissDocumentImport,
  onInsertReference,
  onMoveCategory,
  onReconcileDocumentImport,
  onRefresh,
  onRefreshDocuments,
  onRetryDocument,
  onSearch,
  onSelectKnowledgeBase,
  onSetRAG,
  onUpdateKnowledgeBase,
  onUploadDocument,
  onCancelUpload,
  uploadingDocument,
  pendingKnowledge,
  pendingSettings,
  profiles,
  searchResult,
}: KnowledgePanelProps) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(createStyles);
  const [selectedID, setSelectedID] = useState("");
  const [detailTab, setDetailTab] = useState<DetailTab | null>(null);
  const [filterText, setFilterText] = useState("");
  const [semanticQuery, setSemanticQuery] = useState("");
  const [documentQuery, setDocumentQuery] = useState("");
  const [appliedDocumentQuery, setAppliedDocumentQuery] = useState("");
  const [showCatalogManagement, setShowCatalogManagement] = useState(false);
  const [showSessionRAG, setShowSessionRAG] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [baseName, setBaseName] = useState("");
  const [parentID, setParentID] = useState("");
  const [profileID, setProfileID] = useState("");
  const [managedCategoryID, setManagedCategoryID] = useState("");
  const [categoryMoveParentID, setCategoryMoveParentID] = useState("");
  const [recursiveDeleteID, setRecursiveDeleteID] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [pendingRAGMode, setPendingRAGMode] = useState<string | null>(null);

  const sortedBases = useMemo(
    () => [...knowledgeBases].sort((left, right) => left.name.localeCompare(right.name)),
    [knowledgeBases],
  );
  const selectedBase = sortedBases.find((base) => base.id === selectedID);
  const unresolvedImport = documentImportStatus && documentImportStatus.phase !== "complete";
  const uploadDisabled = !uploadingDocument && Boolean(pendingKnowledge || unresolvedImport);
  const managedCategory = categories.find((category) => category.id === managedCategoryID);
  const availableMoveParents = managedCategory
    ? categories.filter(
        (category) =>
          category.id !== managedCategory.id &&
          !(category.ancestor_ids || []).includes(managedCategory.id),
      )
    : [];
  const settings = normalizeRAG(activeSession?.rag);
  const [topKDraft, setTopKDraft] = useState(String(settings.top_k));
  const canUpdateRAG = Boolean(activeSession);
  const baseInScope = Boolean(selectedBase && settings.knowledge_base_ids.includes(selectedBase.id));

  useEffect(() => {
    if (readOnly && documentCatalog && baseInScope) onRefreshDocuments();
  }, [activeSession?.id, baseInScope, documentCatalog, onRefreshDocuments, readOnly, selectedID]);

  useEffect(() => {
    if (selectedID && sortedBases.some((base) => base.id === selectedID)) return;
    const nextID = sortedBases[0]?.id || "";
    setSelectedID(nextID);
    if (nextID) onSelectKnowledgeBase(nextID);
  }, [onSelectKnowledgeBase, selectedID, sortedBases]);

  useEffect(() => {
    if (!pendingSettings) {
      setPendingRAGMode(null);
      setTopKDraft(String(settings.top_k));
    }
  }, [pendingSettings, settings.top_k]);

  const selectBase = (knowledgeBaseID: string) => {
    setDocumentQuery("");
    setAppliedDocumentQuery("");
    setSelectedID(knowledgeBaseID);
    setDetailTab(null);
    onSelectKnowledgeBase(knowledgeBaseID);
  };

  const openBaseSettings = (knowledgeBaseID: string) => {
    setSelectedID(knowledgeBaseID);
    setDetailTab("config");
    onSelectKnowledgeBase(knowledgeBaseID);
  };

  const toggleID = (values: string[], value: string) =>
    values.includes(value) ? values.filter((item) => item !== value) : [...values, value];

  const updateRAG = (next: Partial<RAGSettings>) => {
    if (!canUpdateRAG || pendingSettings) return false;
    const draft = { ...settings, ...next };
    if (readOnly) {
      draft.category_ids = [];
      draft.knowledge_base_ids = draft.knowledge_base_ids.filter((id) => knowledgeBases.some((base) => base.id === id));
      draft.top_k = Math.min(draft.top_k, 50);
    }
    const sent = onSetRAG(draft);
    if (sent && next.mode) setPendingRAGMode(next.mode);
    return sent;
  };

  const commitTopK = () => {
    const topK = Math.min(readOnly ? 50 : 100, Math.max(1, Math.trunc(Number(topKDraft)) || 8));
    setTopKDraft(String(topK));
    if (topK !== settings.top_k) updateRAG({ top_k: topK });
  };

  const closeCatalogManagement = () => {
    setManagedCategoryID("");
    setRecursiveDeleteID("");
    setShowCatalogManagement(false);
  };

  return (
    <>
      <View style={styles.content}>
        {/* 1. 向量知识库区域 */}
        <View style={styles.protoSectionHeader}>
          <Text style={styles.protoSectionTitle}>{readOnly ? "知识库" : "向量知识库"}</Text>
          {!readOnly ? <Pressable
            disabled={pendingKnowledge}
            onPress={() => {
              setManagedCategoryID("");
              setRecursiveDeleteID("");
              setShowCatalogManagement(true);
            }}
            style={({ pressed }) =>
              buttonFeedback(
                [styles.protoNewKbBtn, pendingKnowledge && styles.disabledButton],
                pressed,
              )
            }
          >
            <Text style={styles.protoNewKbBtnText}>+ 新建知识库</Text>
          </Pressable> : null}
        </View>

        {message ? <Text style={styles.statusMessage}>{message}</Text> : null}

        {/* 知识库卡片流 */}
        <View style={styles.kbList}>
          {sortedBases.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyCardTitle}>{readOnly ? "暂无可用知识库" : "暂无向量知识库"}</Text>
              <Text style={styles.emptyCardSubtitle}>
                {readOnly ? "请检查服务端配置及 Knowledge 授权。" : "点击右上角“+ 新建知识库”开始添加"}
              </Text>
            </View>
          ) : (
            sortedBases.map((kb) => {
              const isSelected = kb.id === selectedID;
              const docCount = isSelected ? documents.length : 0;
              const chunkCount = isSelected
                ? jobs.reduce((acc, job) => acc + (job.total_chunks || 0), 0)
                : 0;

              return (
                <Pressable
                  key={kb.id}
                  onPress={() => selectBase(kb.id)}
                  style={({ pressed }) =>
                    buttonFeedback(
                      [styles.kbCard, isSelected && styles.kbCardSelected],
                      pressed,
                    )
                  }
                >
                  <View style={styles.kbHeaderRow}>
                    <View style={styles.kbTitleGroup}>
                      <Feather color={palette.brand} name="clipboard" size={16} />
                      <Text numberOfLines={1} style={styles.kbTitle}>
                        {kb.name}
                      </Text>
                    </View>
                    <View style={styles.connectedBadge}>
                      <Text style={styles.connectedText}>
                        {readOnly ? (settings.knowledge_base_ids.includes(kb.id) ? "会话已选择" : "会话未选择") : (isSelected ? "已连接" : "就绪")}
                      </Text>
                    </View>
                  </View>

                  <Text numberOfLines={2} style={styles.kbDesc}>
                    {kb.description || (readOnly ? "" : "涵盖相关业务文档与向量检索切片数据")}
                  </Text>

                  {readOnly ? (
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: settings.knowledge_base_ids.includes(kb.id) }}
                      disabled={!canUpdateRAG || pendingSettings}
                      onPress={(event) => {
                        event.stopPropagation();
                        updateRAG({ knowledge_base_ids: toggleID(settings.knowledge_base_ids, kb.id) });
                      }}
                      style={styles.kbManageBtn}
                    >
                      <Text style={styles.kbManageBtnText}>{settings.knowledge_base_ids.includes(kb.id) ? "从会话移除" : "加入当前会话"}</Text>
                    </Pressable>
                  ) : <View style={styles.kbFooterRow}>
                    <Text style={styles.kbStatText}>
                      {docCount > 0 ? `${docCount} 篇文档` : "文档已同步"}
                    </Text>
                    <Text style={styles.kbStatText}>
                      {chunkCount > 0 ? `${chunkCount} 个向量分块` : "已连接"}
                    </Text>
                    <Pressable
                      hitSlop={8}
                      onPress={(e) => {
                        e.stopPropagation();
                        openBaseSettings(kb.id);
                      }}
                      style={styles.kbManageBtn}
                    >
                      <Feather color={palette.ink2} name="sliders" size={14} />
                      <Text style={styles.kbManageBtnText}>管理</Text>
                    </Pressable>
                  </View>}
                </Pressable>
              );
            })
          )}
        </View>

        {/* 2. 已索引文档区域 */}
        <View style={styles.docPanel}>
          <View style={styles.docPanelHeader}>
            <Text style={styles.docPanelTitle}>{readOnly ? "已发布文档" : "已索引文档"}</Text>
            {!readOnly ? <Pressable
              disabled={uploadDisabled}
              onPress={() => {
                if (uploadingDocument) {
                  onCancelUpload();
                } else if (selectedBase) {
                  onUploadDocument(selectedBase.id, selectedBase.name);
                } else if (sortedBases.length > 0) {
                  const first = sortedBases[0];
                  selectBase(first.id);
                  onUploadDocument(first.id, first.name);
                } else {
                  setShowCatalogManagement(true);
                }
              }}
              style={({ pressed }) =>
                buttonFeedback([styles.uploadDocBtn, uploadDisabled && styles.disabledButton], pressed)
              }
            >
              <Text style={styles.uploadDocBtnText}>{uploadingDocument ? "取消上传" : "上传文档"}</Text>
            </Pressable> : null}
          </View>
          {readOnly && documentCatalog && baseInScope ? (
            <View style={styles.toolbarRow}>
              <TextInput
                onChangeText={setDocumentQuery}
                placeholder="按标题筛选"
                placeholderTextColor={palette.ink4}
                style={[styles.input, styles.flex]}
                value={documentQuery}
                maxLength={200}
                onSubmitEditing={() => { setAppliedDocumentQuery(documentQuery.trim()); onRefreshDocuments(documentQuery.trim()); }}
              />
              <Pressable disabled={pendingKnowledge} onPress={() => { setAppliedDocumentQuery(documentQuery.trim()); onRefreshDocuments(documentQuery.trim()); }}
                style={({ pressed }) => buttonFeedback(styles.uploadDocBtn, pressed)}>
                <Text style={styles.uploadDocBtnText}>查找</Text>
              </Pressable>
            </View>
          ) : null}

          {documentImportStatus ? (
            <>
              <Text accessibilityLiveRegion="polite" style={styles.statusMessage}>
                {`${documentImportStatus.knowledgeBaseName} / ${documentImportStatus.fileName}\n${documentImportStatus.phase === "checking" ? "正在刷新原知识库的文档列表…" : documentImportStatus.message}`}
              </Text>
              {documentImportStatus.phase === "unknown" || documentImportStatus.phase === "review" ? (
                <View style={styles.docPanelHeader}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      if (sortedBases.some((base) => base.id === documentImportStatus.knowledgeBaseID)) {
                        setSelectedID(documentImportStatus.knowledgeBaseID);
                        setDetailTab(null);
                        onSelectKnowledgeBase(documentImportStatus.knowledgeBaseID);
                      }
                      onReconcileDocumentImport();
                    }}
                    style={({ pressed }) => buttonFeedback(styles.uploadDocBtn, pressed)}
                  >
                    <Text style={styles.uploadDocBtnText}>检查原知识库</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={onDismissDocumentImport}
                    style={({ pressed }) => buttonFeedback(styles.uploadDocBtn, pressed)}
                  >
                    <Text style={styles.uploadDocBtnText}>已核对，解除提示</Text>
                  </Pressable>
                </View>
              ) : null}
            </>
          ) : null}

          {(readOnly && (!documentCatalog || !baseInScope)) || documents.length === 0 ? (
            <View style={styles.emptyDocBox}>
              <Text style={styles.emptyDocText}>
                {readOnly ? (!documentCatalog ? "当前连接尚未开通文档目录。" : !baseInScope ? "将知识库加入当前会话后即可浏览。" : "暂无匹配的已发布文档。") : selectedBase
                  ? "当前知识库暂无文档，可点击右上角“上传文档”"
                  : "请选择或新建一个知识库以查看文档"}
              </Text>
            </View>
          ) : (
            documents.map((doc, idx) => {
              const isReady = doc.status === "ready";
              const isFailed = doc.status === "failed";
              const failedJob = isFailed && jobs.find((job) => job.document_id === doc.id && job.status === "failed");
              const sizeLabel = doc.content_type || "通用文档";

              return (
                <View
                  key={doc.id}
                  style={[
                    styles.docItemRow,
                    idx === documents.length - 1 && styles.docItemRowLast,
                  ]}
                >
                  <View style={styles.docInfo}>
                    <View style={styles.iconRow}>
                      <Feather color={palette.brand} name="file-text" size={15} />
                      <Text numberOfLines={1} style={[styles.docTitle, styles.flex]}>
                        {doc.file_name}
                      </Text>
                    </View>
                    <Text style={styles.docMeta}>
                      {sizeLabel}
                      {readOnly ? (doc.published_at ? ` · ${formatDate(doc.published_at)}` : "") : doc.updated_at ? ` · ${formatDate(doc.updated_at)}` : ""}
                    </Text>
                  </View>
                  <View style={styles.docActions}>
                    {onInsertReference && selectedBase ? (
                      <Pressable
                        hitSlop={4}
                        onPress={() => onInsertReference(`[引用知识库文档 · ${selectedBase.name} / ${doc.file_name}]`)}
                        style={({ pressed }) => buttonFeedback(styles.refPillBtn, pressed)}
                      >
                        <Feather color={palette.brandLight} name="corner-up-left" size={12} />
                        <Text style={styles.refPillText}>引用</Text>
                      </Pressable>
                    ) : null}
                    <View
                      style={[
                        styles.docStatusBadge,
                        isReady && styles.docStatusBadgeReady,
                        isFailed && styles.docStatusBadgeFailed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.docStatusText,
                          isReady && styles.docStatusTextReady,
                          isFailed && styles.docStatusTextFailed,
                        ]}
                      >
                        {readOnly ? "已发布" : isReady ? "已解析" : isFailed ? "失败" : "解析中"}
                      </Text>
                    </View>
                    {failedJob && selectedBase ? (
                      <Pressable
                        accessibilityLabel="重试索引"
                        disabled={pendingKnowledge}
                        hitSlop={4}
                        onPress={() => onRetryDocument(selectedBase.id, failedJob.id)}
                        style={({ pressed }) => buttonFeedback([styles.rowAction, pendingKnowledge && styles.disabledButton], pressed)}
                      >
                        <Text style={styles.rowActionText}>重试</Text>
                      </Pressable>
                    ) : null}
                    {!readOnly ? <Pressable
                      hitSlop={6}
                      onPress={() => {
                        if (selectedBase) onDeleteDocument(selectedBase.id, doc.id);
                      }}
                      style={styles.docDeleteBtn}
                    >
                      <Feather color={palette.ink3} name="x" size={14} />
                    </Pressable> : null}
                  </View>
                </View>
              );
            })
          )}
          {readOnly && documentCatalog && baseInScope && documentCursor ? (
            <Pressable disabled={pendingKnowledge} onPress={() => onRefreshDocuments(appliedDocumentQuery, documentCursor)}
              style={({ pressed }) => buttonFeedback(styles.uploadDocBtn, pressed)}>
              <Text style={styles.uploadDocBtnText}>加载更多</Text>
            </Pressable>
          ) : null}
          {readOnly && baseInScope && selectedBase ? (
            <SearchPanel
              buttonFeedback={buttonFeedback}
              onChangeQuery={setSemanticQuery}
              onReadCitation={onReadCitation}
              onSearch={() => onSearch(semanticQuery, { ...settings, category_ids: [], knowledge_base_ids: [selectedBase.id] })}
              pending={pendingKnowledge}
              query={semanticQuery}
              result={searchResult}
            />
          ) : null}
        </View>

      <View style={styles.sessionSection}>
        <Pressable
          onPress={() => setShowSessionRAG((current) => !current)}
          style={({ pressed }) => buttonFeedback(styles.sessionSummaryRow, pressed)}
        >
          <View style={styles.flex}>
            <Text style={styles.sectionTitle}>当前会话检索</Text>
            <Text style={styles.meta}>
              {modeLabel(settings.mode)} · Top K {settings.top_k}
            </Text>
          </View>
          {pendingSettings ? <ButtonContent color={palette.ink1} loading text="保存中" /> : null}
          <Text style={styles.disclosure}>{showSessionRAG ? "收起" : "设置"}</Text>
        </Pressable>

        {showSessionRAG ? (
          <View style={styles.sessionSettingsBody}>
            {!canUpdateRAG ? <Text style={styles.errorText}>请先连接并加载会话</Text> : null}
            <View style={styles.modeRow}>
              {(["off", "manual", "auto", "always"] as const).map((mode) => (
                <Pressable
                  disabled={!canUpdateRAG || pendingSettings || settings.mode === mode}
                  key={mode}
                  onPress={() => updateRAG({ mode })}
                  style={({ pressed }) =>
                    buttonFeedback(
                      [
                        styles.modeButton,
                        settings.mode === mode && styles.modeButtonActive,
                        (!canUpdateRAG || pendingSettings) && styles.disabledButton,
                      ],
                      pressed,
                    )
                  }
                >
                  {pendingSettings && pendingRAGMode === mode ? (
                    <ActivityIndicator color={palette.ink1} size="small" />
                  ) : null}
                  <Text style={[styles.modeText, settings.mode === mode && styles.modeTextActive]}>
                    {modeLabel(mode)}
                  </Text>
                </Pressable>
              ))}
            </View>
            <View style={styles.modeExplainBox}>
              {(["off", "manual", "auto", "always"] as const).map((mode) => {
                const isSelected = settings.mode === mode;
                return (
                  <Pressable
                    disabled={!canUpdateRAG || pendingSettings || isSelected}
                    key={mode}
                    onPress={() => updateRAG({ mode })}
                    style={({ pressed }) =>
                      buttonFeedback(
                        [
                          styles.modeExplainItem,
                          isSelected && styles.modeExplainItemActive,
                        ],
                        pressed,
                      )
                    }
                  >
                    <View style={styles.iconRow}>
                      <Feather color={isSelected ? palette.brand : palette.ink4} name="circle" size={8} />
                      <Text style={[styles.modeExplainText, styles.flex, isSelected && styles.modeExplainTextActive]}>
                        <Text style={[styles.modeExplainLabel, isSelected && styles.modeExplainLabelActive]}>
                          {modeLabel(mode)}：
                        </Text>
                        {modeDescription(mode)}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.rowBetween}>
              <Text style={styles.meta}>Top K</Text>
              <TextInput
                editable={canUpdateRAG && !pendingSettings}
                keyboardType="number-pad"
                onChangeText={setTopKDraft}
                onEndEditing={commitTopK}
                style={[styles.smallInput, (!canUpdateRAG || pendingSettings) && styles.disabledButton]}
                value={topKDraft}
              />
            </View>
            <Text style={styles.meta}>检索范围</Text>
            <View style={styles.chipWrap}>
              {categories.map((category) => (
                <Pressable
                  disabled={!canUpdateRAG || pendingSettings}
                  key={category.id}
                  onPress={() =>
                    updateRAG({ category_ids: toggleID(settings.category_ids, category.id) })
                  }
                  style={({ pressed }) =>
                    buttonFeedback(
                      [
                        styles.scopeChip,
                        settings.category_ids.includes(category.id) && styles.scopeChipActive,
                        (!canUpdateRAG || pendingSettings) && styles.disabledButton,
                      ],
                      pressed,
                    )
                  }
                >
                  <View style={styles.iconRow}>
                    {settings.category_ids.includes(category.id) ? (
                      <Feather color={palette.ok} name="check" size={14} />
                    ) : null}
                    <Text style={styles.scopeText}>
                      {categoryPathLabel(category, categories)}
                    </Text>
                  </View>
                </Pressable>
              ))}
              {sortedBases.map((base) => (
                <Pressable
                  disabled={!canUpdateRAG || pendingSettings}
                  key={base.id}
                  onPress={() =>
                    updateRAG({ knowledge_base_ids: toggleID(settings.knowledge_base_ids, base.id) })
                  }
                  style={({ pressed }) =>
                    buttonFeedback(
                      [
                        styles.scopeChip,
                        settings.knowledge_base_ids.includes(base.id) && styles.scopeChipActive,
                        (!canUpdateRAG || pendingSettings) && styles.disabledButton,
                      ],
                      pressed,
                    )
                  }
                >
                  <View style={styles.iconRow}>
                    {settings.knowledge_base_ids.includes(base.id) ? (
                      <Feather color={palette.ok} name="check" size={14} />
                    ) : null}
                    <Text style={styles.scopeText}>
                      {base.name}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
        </View>
      </View>

      <ResponsiveFormModal
        buttonFeedback={buttonFeedback}
        footer={(
          <Pressable onPress={closeCatalogManagement} style={({ pressed }) => buttonFeedback(styles.footerDoneButton, pressed)}>
            <Text style={styles.footerDoneText}>完成</Text>
          </Pressable>
        )}
        onClose={closeCatalogManagement}
        title={managedCategory ? "管理目录" : "新建目录或知识库"}
        visible={showCatalogManagement}
      >
        <CatalogManagement
          availableMoveParents={availableMoveParents}
          baseName={baseName}
          buttonFeedback={buttonFeedback}
          categories={categories}
          categoryMoveParentID={categoryMoveParentID}
          categoryName={categoryName}
          managedCategory={managedCategory}
          onCreateCategory={() => {
            if (onCreateCategory(categoryName, parentID)) setCategoryName("");
          }}
          onCreateKnowledgeBase={() => {
            if (onCreateKnowledgeBase(baseName, parentID, profileID)) setBaseName("");
          }}
          onDeleteCategory={onDeleteCategory}
          onMoveCategory={onMoveCategory}
          onSelectMoveParent={setCategoryMoveParentID}
          onSelectParent={setParentID}
          onSelectProfile={setProfileID}
          parentID={parentID}
          pending={pendingKnowledge}
          profileID={profileID}
          profiles={profiles}
          recursiveDeleteID={recursiveDeleteID}
          setBaseName={setBaseName}
          setCategoryName={setCategoryName}
          setRecursiveDeleteID={setRecursiveDeleteID}
        />
      </ResponsiveFormModal>

      <ResponsiveFormModal
        buttonFeedback={buttonFeedback}
        footer={(
          <Pressable onPress={() => setDetailTab(null)} style={({ pressed }) => buttonFeedback(styles.footerDoneButton, pressed)}>
            <Text style={styles.footerDoneText}>完成</Text>
          </Pressable>
        )}
        onClose={() => setDetailTab(null)}
        title={selectedBase?.name || "知识库详情"}
        visible={Boolean(selectedBase && detailTab)}
      >
        {selectedBase ? (
          <>
            <Text style={styles.meta}>{selectedBase.description || "未填写描述"}</Text>
            <View style={styles.tabRow}>
              {(["search", "config"] as const).map((tab) => (
                <Pressable
                  key={tab}
                  onPress={() => setDetailTab(tab)}
                  style={({ pressed }) =>
                    buttonFeedback([styles.tabButton, detailTab === tab && styles.tabButtonActive], pressed)
                  }
                >
                  <Text style={[styles.tabText, detailTab === tab && styles.tabTextActive]}>{tab === "search" ? "检索测试" : "知识库设置"}</Text>
                </Pressable>
              ))}
            </View>
            {detailTab === "search" ? (
              <SearchPanel
                buttonFeedback={buttonFeedback}
                onChangeQuery={setSemanticQuery}
                onInsertReference={onInsertReference ? (snippet) => {
                  setDetailTab(null);
                  onInsertReference(snippet);
                } : undefined}
                onSearch={() =>
                  onSearch(semanticQuery, {
                    ...settings,
                    category_ids: [],
                    knowledge_base_ids: [selectedBase.id],
                  })
                }
                pending={pendingKnowledge}
                query={semanticQuery}
                result={searchResult}
              />
            ) : null}
            {detailTab === "config" ? (
              <ConfigPanel
                base={selectedBase}
                buttonFeedback={buttonFeedback}
                categories={categories}
                onDelete={(knowledgeBaseID) => {
                  const sent = onDeleteKnowledgeBase(knowledgeBaseID);
                  if (sent) setDetailTab(null);
                  return sent;
                }}
                onUpdate={onUpdateKnowledgeBase}
                pending={pendingKnowledge}
                profiles={profiles}
              />
            ) : null}
          </>
        ) : null}
      </ResponsiveFormModal>
    </>
  );
}

type ExplorerProps = {
  bases: KnowledgeBase[];
  buttonFeedback: ButtonFeedback;
  categories: KnowledgeCategory[];
  documents: KnowledgeDocument[];
  expanded: Record<string, boolean>;
  filterText: string;
  jobs: KnowledgeIndexingJob[];
  onDeleteDocument: (knowledgeBaseID: string, documentID: string) => void;
  onManageBase: (knowledgeBaseID: string) => void;
  onManageCategory: (category: KnowledgeCategory) => void;
  onRetryDocument: (knowledgeBaseID: string, jobID: string) => void;
  onSelectBase: (knowledgeBaseID: string) => void;
  onToggleCategory: (categoryID: string) => void;
  pending: boolean;
  selectedBaseID: string;
};

function KnowledgeExplorer({
  bases,
  buttonFeedback,
  categories,
  documents,
  expanded,
  filterText,
  jobs,
  onDeleteDocument,
  onManageBase,
  onManageCategory,
  onRetryDocument,
  onSelectBase,
  onToggleCategory,
  pending,
  selectedBaseID,
}: ExplorerProps) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(createStyles);
  const query = filterText.trim().toLocaleLowerCase();
  const roots = categories.filter((category) => !category.parent_id);

  const documentMatches = (document: KnowledgeDocument) =>
    !query || document.file_name.toLocaleLowerCase().includes(query);
  const baseMatches = (base: KnowledgeBase) =>
    !query ||
    base.name.toLocaleLowerCase().includes(query) ||
    (base.id === selectedBaseID && documents.some(documentMatches));

  const categoryMatches = (category: KnowledgeCategory): boolean => {
    if (!query || category.name.toLocaleLowerCase().includes(query)) return true;
    if (bases.some((base) => base.category_id === category.id && baseMatches(base))) return true;
    return categories.some(
      (candidate) => candidate.parent_id === category.id && categoryMatches(candidate),
    );
  };

  const renderDocuments = (base: KnowledgeBase, depth: number) => {
    if (base.id !== selectedBaseID) return null;
    const visibleDocuments = documents.filter(documentMatches);
    if (pending && documents.length === 0) {
      return (
        <View style={[styles.loadingRow, { paddingLeft: 48 + depth * 18 }]}>
          <ActivityIndicator color={palette.ink1} size="small" />
          <Text style={styles.meta}>加载文档中</Text>
        </View>
      );
    }
    if (visibleDocuments.length === 0) {
      return (
        <Text style={[styles.emptyInline, { paddingLeft: 48 + depth * 18 }]}>
          {query ? "没有匹配文档" : "暂无文档"}
        </Text>
      );
    }
    return visibleDocuments.map((document) => {
      const job = jobs.find((candidate) => candidate.document_id === document.id);
      const progress = job && job.total_chunks > 0
        ? Math.round((job.completed_chunks / job.total_chunks) * 100)
        : 0;
      return (
        <View key={document.id} style={[styles.documentRow, { paddingLeft: 48 + depth * 18 }]}>
          <View style={styles.documentMark} />
          <View style={styles.flex}>
            <Text numberOfLines={1} style={styles.documentName}>{document.file_name}</Text>
            <Text style={styles.documentMeta}>
              {documentStatusLabel(document.status)}
              {job ? ` · ${job.stage} ${progress}%` : ""}
              {document.updated_at ? ` · ${formatDate(document.updated_at)}` : ""}
            </Text>
            {document.failure_reason ? (
              <Text numberOfLines={2} style={styles.errorText}>{document.failure_reason}</Text>
            ) : null}
          </View>
          {document.status === "failed" && job ? (
            <Pressable
              disabled={pending}
              onPress={() => onRetryDocument(base.id, job.id)}
              style={({ pressed }) => buttonFeedback(styles.rowAction, pressed)}
            >
              <Text style={styles.rowActionText}>重试</Text>
            </Pressable>
          ) : null}
          <Pressable
            disabled={pending}
            onPress={() => onDeleteDocument(base.id, document.id)}
            style={({ pressed }) => buttonFeedback(styles.rowAction, pressed)}
          >
            <Text style={styles.deleteText}>删除</Text>
          </Pressable>
        </View>
      );
    });
  };

  const renderBase = (base: KnowledgeBase, depth: number) => {
    if (!baseMatches(base)) return null;
    const selected = base.id === selectedBaseID;
    return (
      <View key={base.id}>
        <View style={[styles.baseRow, selected && styles.baseRowActive, { paddingLeft: 26 + depth * 18 }]}>
          <Pressable
            onPress={() => onSelectBase(base.id)}
            style={({ pressed }) => buttonFeedback(styles.baseMain, pressed)}
          >
            <View style={styles.baseMark} />
            <Text numberOfLines={1} style={styles.baseName}>{base.name}</Text>
            <Text style={styles.rowMeta}>{selected ? documents.length : ""}</Text>
            <Text style={[styles.statusPill, base.rag_enabled ? styles.statusPillOn : styles.statusPillOff]}>
              {base.rag_enabled ? "已启用" : "关闭"}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => onManageBase(base.id)}
            style={({ pressed }) => buttonFeedback(styles.rowAction, pressed)}
          >
            <Text style={styles.rowActionText}>设置</Text>
          </Pressable>
        </View>
        {selected ? renderDocuments(base, depth) : null}
      </View>
    );
  };

  const renderCategory = (category: KnowledgeCategory, depth: number): React.ReactNode => {
    if (!categoryMatches(category)) return null;
    const children = categories.filter((candidate) => candidate.parent_id === category.id);
    const categoryBases = bases.filter((base) => base.category_id === category.id);
    const open = query ? true : expanded[category.id] !== false;
    return (
      <View key={category.id}>
        <View style={[styles.categoryRow, { paddingLeft: 8 + depth * 18 }]}>
          <Pressable
            onPress={() => onToggleCategory(category.id)}
            style={({ pressed }) => buttonFeedback(styles.categoryMain, pressed)}
          >
            <Feather color={palette.ink3} name={open ? "chevron-down" : "chevron-right"} size={14} />
            <View style={styles.folderMark} />
            <Text numberOfLines={1} style={styles.categoryName}>{category.name}</Text>
            <Text style={styles.rowMeta}>{categoryBases.length}</Text>
          </Pressable>
          <Pressable
            onPress={() => onManageCategory(category)}
            style={({ pressed }) => buttonFeedback(styles.rowAction, pressed)}
          >
            <Text style={styles.rowActionText}>管理</Text>
          </Pressable>
        </View>
        {open ? (
          <>
            {categoryBases.map((base) => renderBase(base, depth + 1))}
            {children.map((child) => renderCategory(child, depth + 1))}
          </>
        ) : null}
      </View>
    );
  };

  const rootBases = bases.filter((base) => !base.category_id);
  return (
    <View style={styles.tree}>
      {roots.map((category) => renderCategory(category, 0))}
      {rootBases.map((base) => renderBase(base, 0))}
    </View>
  );
}

type CatalogManagementProps = {
  availableMoveParents: KnowledgeCategory[];
  baseName: string;
  buttonFeedback: ButtonFeedback;
  categories: KnowledgeCategory[];
  categoryMoveParentID: string;
  categoryName: string;
  managedCategory?: KnowledgeCategory;
  onCreateCategory: () => void;
  onCreateKnowledgeBase: () => void;
  onDeleteCategory: (categoryID: string, recursive?: boolean) => boolean;
  onMoveCategory: (categoryID: string, parentID?: string) => boolean;
  onSelectMoveParent: (parentID: string) => void;
  onSelectParent: (parentID: string) => void;
  onSelectProfile: (profileID: string) => void;
  parentID: string;
  pending: boolean;
  profileID: string;
  profiles: KnowledgeIndexProfile[];
  recursiveDeleteID: string;
  setBaseName: (value: string) => void;
  setCategoryName: (value: string) => void;
  setRecursiveDeleteID: (value: string) => void;
};

function CatalogManagement({
  availableMoveParents,
  baseName,
  buttonFeedback,
  categories,
  categoryMoveParentID,
  categoryName,
  managedCategory,
  onCreateCategory,
  onCreateKnowledgeBase,
  onDeleteCategory,
  onMoveCategory,
  onSelectMoveParent,
  onSelectParent,
  onSelectProfile,
  parentID,
  pending,
  profileID,
  profiles,
  recursiveDeleteID,
  setBaseName,
  setCategoryName,
  setRecursiveDeleteID,
}: CatalogManagementProps) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.managementPanel}>
      {managedCategory ? (
        <View style={styles.managementBlock}>
          <Text style={styles.meta}>{categoryPathLabel(managedCategory, categories)}</Text>
          <Text style={styles.meta}>移动到</Text>
          <View style={styles.chipWrap}>
            <ScopeChip active={!categoryMoveParentID} label="根目录" onPress={() => onSelectMoveParent("")} />
            {availableMoveParents.map((category) => (
              <ScopeChip
                active={categoryMoveParentID === category.id}
                key={category.id}
                label={categoryPathLabel(category, categories)}
                onPress={() => onSelectMoveParent(category.id)}
              />
            ))}
          </View>
          <View style={styles.inlineActions}>
            <Pressable
              disabled={pending || categoryMoveParentID === (managedCategory.parent_id || "")}
              onPress={() => onMoveCategory(managedCategory.id, categoryMoveParentID)}
              style={({ pressed }) =>
                buttonFeedback(
                  [
                    styles.secondaryButton,
                    (pending || categoryMoveParentID === (managedCategory.parent_id || "")) && styles.disabledButton,
                  ],
                  pressed,
                )
              }
            >
              <Text style={styles.secondaryText}>移动目录</Text>
            </Pressable>
            <Pressable
              disabled={pending}
              onPress={() => onDeleteCategory(managedCategory.id, false)}
              style={({ pressed }) => buttonFeedback(styles.deleteOutlineButton, pressed)}
            >
              <Text style={styles.deleteText}>删除空目录</Text>
            </Pressable>
          </View>
          <Pressable
            disabled={pending}
            onPress={() => {
              if (recursiveDeleteID !== managedCategory.id) {
                setRecursiveDeleteID(managedCategory.id);
                return;
              }
              if (onDeleteCategory(managedCategory.id, true)) setRecursiveDeleteID("");
            }}
            style={({ pressed }) => buttonFeedback(styles.dangerButton, pressed)}
          >
            <Text style={styles.dangerText}>
              {recursiveDeleteID === managedCategory.id ? "再次确认递归删除" : "递归删除目录及知识库"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.managementBlock}>
        <Text style={styles.sectionTitle}>创建内容</Text>
        <Text style={styles.meta}>创建位置</Text>
        <View style={styles.chipWrap}>
          <ScopeChip active={!parentID} label="根目录" onPress={() => onSelectParent("")} />
          {categories.map((category) => (
            <ScopeChip
              active={parentID === category.id}
              key={category.id}
              label={categoryPathLabel(category, categories)}
              onPress={() => onSelectParent(category.id)}
            />
          ))}
        </View>
        <View style={styles.createRow}>
          <TextInput
            onChangeText={setCategoryName}
            placeholder="新目录"
            placeholderTextColor={palette.ink4}
            style={[styles.input, styles.flex]}
            value={categoryName}
          />
          <Pressable
            disabled={pending || !categoryName.trim()}
            onPress={onCreateCategory}
            style={({ pressed }) =>
              buttonFeedback(
                [styles.primaryButton, (pending || !categoryName.trim()) && styles.disabledButton],
                pressed,
              )
            }
          >
            <ButtonContent loading={pending} text="新建目录" />
          </Pressable>
        </View>
        {profiles.length > 0 ? (
          <>
            <Text style={styles.meta}>索引配置</Text>
            <View style={styles.chipWrap}>
              {profiles.filter((profile) => profile.status === "active").map((profile) => (
                <ScopeChip
                  active={profileID === profile.id}
                  key={profile.id}
                  label={profile.name}
                  onPress={() => onSelectProfile(profile.id)}
                />
              ))}
            </View>
          </>
        ) : null}
        <View style={styles.createRow}>
          <TextInput
            onChangeText={setBaseName}
            placeholder="新知识库"
            placeholderTextColor={palette.ink4}
            style={[styles.input, styles.flex]}
            value={baseName}
          />
          <Pressable
            disabled={pending || !baseName.trim()}
            onPress={onCreateKnowledgeBase}
            style={({ pressed }) =>
              buttonFeedback(
                [styles.primaryButton, (pending || !baseName.trim()) && styles.disabledButton],
                pressed,
              )
            }
          >
            <ButtonContent loading={pending} text="新建知识库" />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function ScopeChip({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable onPress={onPress} style={[styles.scopeChip, active && styles.scopeChipActive]}>
      <Text style={styles.scopeText}>{label}</Text>
    </Pressable>
  );
}

function SearchPanel({
  buttonFeedback,
  onChangeQuery,
  onInsertReference,
  onReadCitation,
  onSearch,
  pending,
  query,
  result,
}: {
  buttonFeedback: ButtonFeedback;
  onChangeQuery: (value: string) => void;
  onInsertReference?: (snippet: string) => void;
  onReadCitation?: (hit: import("../../protocol").KnowledgeCitation) => void;
  onSearch: () => void;
  pending: boolean;
  query: string;
  result: KnowledgeSearchPreviewResultPayload | null;
}) {
  const { palette } = useAppTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.detailBody}>
      <View style={styles.toolbarRow}>
        <TextInput
          onChangeText={onChangeQuery}
          onSubmitEditing={onSearch}
          placeholder="输入检索问题"
          placeholderTextColor={palette.ink4}
          style={[styles.input, styles.flex]}
          value={query}
        />
        <Pressable
          disabled={pending || !query.trim()}
          onPress={onSearch}
          style={({ pressed }) =>
            buttonFeedback(
              [styles.primaryButton, (pending || !query.trim()) && styles.disabledButton],
              pressed,
            )
          }
        >
          <ButtonContent loading={pending} text="检索" />
        </Pressable>
      </View>
      {result ? (
        <View style={styles.searchResults}>
          <Text style={styles.meta}>
            {result.hits.length} 个片段{onReadCitation ? "" : ` · ${result.profiles.length} 个索引配置`}
          </Text>
          {result.error ? <Text style={styles.errorText}>{result.error}</Text> : null}
          {result.hits.map((hit) => (
            <View key={hit.chunk_id} style={styles.hitRow}>
              <View style={styles.rowBetween}>
                <Text style={[styles.hitTitle, styles.flex]}>[{hit.rank}] {hit.source_name || hit.document_id}</Text>
                {onReadCitation ? (
                  <Pressable onPress={() => onReadCitation(hit)} style={({ pressed }) => buttonFeedback(styles.refPillBtn, pressed)}>
                    <Text style={styles.refPillText}>查看来源</Text>
                  </Pressable>
                ) : onInsertReference ? (
                  <Pressable
                    onPress={() =>
                      onInsertReference(`[引用知识库片段 · ${hit.source_name || hit.document_id}]\n${hit.text}`)
                    }
                    style={({ pressed }) => buttonFeedback(styles.refPillBtn, pressed)}
                  >
                    <Feather color={palette.brandLight} name="corner-up-left" size={12} />
                    <Text style={styles.refPillText}>引用</Text>
                  </Pressable>
                ) : null}
              </View>
              <Text selectable style={styles.hitText}>{hit.text}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ConfigPanel({
  base,
  buttonFeedback,
  categories,
  onDelete,
  onUpdate,
  pending,
  profiles,
}: {
  base: KnowledgeBase;
  buttonFeedback: ButtonFeedback;
  categories: KnowledgeCategory[];
  onDelete: (knowledgeBaseID: string) => boolean;
  onUpdate: (base: KnowledgeBase, changes: KnowledgeBaseChanges) => boolean;
  pending: boolean;
  profiles: KnowledgeIndexProfile[];
}) {
  const styles = useThemedStyles(createStyles);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const activeProfiles = profiles.filter((profile) => profile.status === "active" && !profile.deleted);
  return (
    <View style={styles.detailBody}>
      <Text style={styles.meta}>所属目录</Text>
      <View style={styles.chipWrap}>
        <ScopeChip active={!base.category_id} label="根目录" onPress={() => onUpdate(base, { categoryID: "" })} />
        {categories.map((category) => (
          <ScopeChip
            active={base.category_id === category.id}
            key={category.id}
            label={categoryPathLabel(category, categories)}
            onPress={() => onUpdate(base, { categoryID: category.id })}
          />
        ))}
      </View>
      <View style={styles.rowBetween}>
        <View>
          <Text style={styles.meta}>RAG 状态</Text>
          <Text style={styles.documentName}>{base.rag_enabled ? "已启用" : "未启用"}</Text>
        </View>
        <Pressable
          disabled={pending || (!base.rag_enabled && !base.active_index_profile_id)}
          onPress={() => onUpdate(base, { ragEnabled: !base.rag_enabled })}
          style={({ pressed }) =>
            buttonFeedback(
              [
                styles.secondaryButton,
                (pending || (!base.rag_enabled && !base.active_index_profile_id)) && styles.disabledButton,
              ],
              pressed,
            )
          }
        >
          <Text style={styles.secondaryText}>{base.rag_enabled ? "关闭 RAG" : "启用 RAG"}</Text>
        </Pressable>
      </View>
      <Text style={styles.meta}>索引配置</Text>
      <View style={styles.chipWrap}>
        {activeProfiles.map((profile) => (
          <ScopeChip
            active={base.active_index_profile_id === profile.id}
            key={profile.id}
            label={profile.name}
            onPress={() => onUpdate(base, { activeIndexProfileID: profile.id, ragEnabled: true })}
          />
        ))}
      </View>
      <Pressable
        disabled={pending}
        onPress={() => {
          if (!confirmDelete) {
            setConfirmDelete(true);
            return;
          }
          if (onDelete(base.id)) setConfirmDelete(false);
        }}
        style={({ pressed }) => buttonFeedback(styles.dangerButton, pressed)}
      >
        <Text style={styles.dangerText}>{confirmDelete ? "再次确认删除知识库" : "删除知识库"}</Text>
      </Pressable>
    </View>
  );
}

function normalizeRAG(value?: RAGSettings): RAGSettings {
  return {
    mode: value?.mode || "auto",
    knowledge_base_ids: value?.knowledge_base_ids || [],
    category_ids: value?.category_ids || [],
    top_k: value?.top_k || 8,
  };
}

function modeLabel(mode: string) {
  return (
    ({
      off: "关闭",
      manual: "手动搜索",
      auto: "智能按需检索",
      always: "每轮强制检索",
    } as Record<string, string>)[mode] || mode
  );
}

function modeDescription(mode: string): string {
  switch (mode) {
    case "off":
      return "聊天不会使用知识库。";
    case "manual":
      return "只通过知识库搜索按钮查询，不自动参与聊天。";
    case "auto":
      return "模型判断当前问题需要内部资料时，才调用 knowledge_search。";
    case "always":
      return "每条非空消息生成前都执行知识库检索。";
    default:
      return "";
  }
}

function categoryPathLabel(category: KnowledgeCategory, categories: KnowledgeCategory[]) {
  const names = (category.ancestor_ids || [])
    .map((id) => categories.find((candidate) => candidate.id === id)?.name)
    .filter(Boolean);
  return [...names, category.name].join(" / ");
}

function documentStatusLabel(status: string) {
  return ({
    uploaded: "已上传",
    parsing: "解析中",
    chunking: "分块中",
    embedding: "向量化中",
    indexing: "索引中",
    ready: "已就绪",
    failed: "失败",
    deleted: "已删除",
  } as Record<string, string>)[status] || status;
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}

const createStyles = ({ font, palette, shadow }: AppTheme) =>
  StyleSheet.create({
    content: { gap: 12, paddingTop: 10, paddingBottom: 28 },
    headerRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 10 },
    toolbarRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 8 },
    sectionHeader: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 10, justifyContent: "space-between" },
    explorerSection: {
      backgroundColor: palette.surface1,
      borderColor: palette.hairlineStrong,
      borderRadius: radius.lg,
      borderWidth: 1,
      overflow: "hidden",
      ...shadow.card,
    },
    sessionSection: {
      backgroundColor: palette.surface1,
      borderColor: palette.hairlineStrong,
      borderRadius: radius.lg,
      borderWidth: 1,
      overflow: "hidden",
      ...shadow.card,
    },
    sessionSummaryRow: { alignItems: "center", flexDirection: "row", gap: 10, minHeight: 58, paddingHorizontal: 12, paddingVertical: 10 },
    sessionSettingsBody: { borderTopColor: palette.hairline, borderTopWidth: 1, gap: 10, padding: 12 },
    detailBody: { gap: 10 },
    tree: { borderTopColor: palette.hairline, borderTopWidth: 1, marginTop: 10 },
    flex: { flex: 1, minWidth: 0 },
    iconRow: { alignItems: "center", flexDirection: "row", gap: 5 },
    eyebrow: { color: palette.ink2, fontSize: font.caption, fontWeight: weight.semibold },
    title: { color: palette.ink1, fontSize: font.display, fontWeight: weight.semibold },
    sectionTitle: { color: palette.ink1, fontSize: font.title, fontWeight: weight.semibold },
    meta: { color: palette.ink2, fontSize: font.label, fontWeight: weight.regular },
    input: { backgroundColor: palette.well, borderColor: palette.hairlineStrong, borderRadius: radius.md - 2, borderWidth: 1, color: palette.ink1, minHeight: 44, minWidth: 0, paddingHorizontal: 12, paddingVertical: 9 },
    smallInput: { backgroundColor: palette.surface1, borderColor: palette.hairlineStrong, borderRadius: radius.sm, borderWidth: 1, color: palette.ink1, maxWidth: "55%", minWidth: 72, paddingHorizontal: 8, paddingVertical: 5, textAlign: "right", width: 120 },
    primaryButton: { alignItems: "center", backgroundColor: palette.brand, borderRadius: radius.md - 2, justifyContent: "center", minHeight: 44, paddingHorizontal: 14, paddingVertical: 8 },
    outlineButton: { alignItems: "center", backgroundColor: palette.brand, borderColor: palette.hairline, borderRadius: radius.sm, borderWidth: 1, justifyContent: "center", minHeight: 40, paddingHorizontal: 10, paddingVertical: 7 },
    secondaryButton: { alignItems: "center", backgroundColor: palette.well, borderRadius: radius.md - 4, paddingHorizontal: 12, paddingVertical: 8 },
    secondaryText: { color: palette.ink1, fontSize: font.caption, fontWeight: weight.semibold },
    iconTextButton: { paddingHorizontal: 6, paddingVertical: 6 },
    iconTextButtonLabel: { color: palette.ink2, fontSize: font.label, fontWeight: weight.semibold },
    newButton: { alignItems: "center", backgroundColor: palette.brand, borderColor: palette.hairline, borderRadius: radius.sm, borderWidth: 1, justifyContent: "center", minHeight: 34, paddingHorizontal: 10, paddingVertical: 6 },
    newButtonText: { color: palette.inkInverse, fontSize: font.label, fontWeight: weight.semibold },
    disabledButton: { opacity: 0.42 },
    statusMessage: { backgroundColor: palette.surface1, borderColor: palette.hairlineStrong, borderRadius: radius.sm, borderWidth: 1, color: palette.ink1, fontSize: font.label, fontWeight: weight.semibold, paddingHorizontal: 10, paddingVertical: 8 },
    emptyText: { color: palette.ink2, paddingHorizontal: 12, paddingVertical: 18, textAlign: "center" },
    emptyInline: { color: palette.ink2, fontSize: font.label, paddingBottom: 10, paddingTop: 8 },
    loadingRow: { alignItems: "center", flexDirection: "row", gap: 8, paddingBottom: 10, paddingTop: 8 },
    categoryRow: { alignItems: "center", borderBottomColor: palette.hairline, borderBottomWidth: 1, flexDirection: "row", minHeight: 46, paddingRight: 8 },
    categoryMain: { alignItems: "center", flex: 1, flexDirection: "row", gap: 8, minHeight: 46, minWidth: 0 },
    arrow: { color: palette.ink3, fontSize: font.title, textAlign: "center", width: 14 },
    folderMark: { backgroundColor: palette.brandWash, borderBottomLeftRadius: radius.xxs, borderBottomRightRadius: radius.xxs, borderTopRightRadius: radius.xxs, height: 12, width: 17 },
    categoryName: { color: palette.ink1, flex: 1, fontSize: font.body, fontWeight: weight.semibold },
    baseRow: { alignItems: "center", borderBottomColor: palette.hairline, borderBottomWidth: 1, flexDirection: "row", minHeight: 44, paddingRight: 8 },
    baseRowActive: { backgroundColor: palette.brandWash },
    baseMain: { alignItems: "center", flex: 1, flexDirection: "row", gap: 8, minHeight: 44, minWidth: 0 },
    baseMark: { backgroundColor: palette.brandWash, borderRadius: radius.xxs, height: 16, width: 13 },
    baseName: { color: palette.ink1, flex: 1, fontSize: font.body, fontWeight: weight.semibold },
    rowMeta: { color: palette.ink2, fontSize: font.caption, minWidth: 18, textAlign: "right" },
    rowAction: { paddingHorizontal: 7, paddingVertical: 7 },
    rowActionText: { color: palette.ink2, fontSize: font.caption, fontWeight: weight.semibold },
    statusPill: { borderRadius: radius.xs, fontSize: font.micro, fontWeight: weight.semibold, overflow: "hidden", paddingHorizontal: 5, paddingVertical: 2 },
    statusPillOn: { backgroundColor: palette.okWash, color: palette.ok },
    statusPillOff: { backgroundColor: palette.well, color: palette.ink2 },
    documentRow: { alignItems: "center", borderBottomColor: palette.hairline, borderBottomWidth: 1, flexDirection: "row", gap: 8, minHeight: 54, paddingRight: 8, paddingVertical: 7 },
    documentMark: { backgroundColor: palette.brandWash, borderColor: palette.cyanWash, borderRadius: radius.xxs, borderWidth: 1, height: 18, width: 14 },
    documentName: { color: palette.ink1, fontSize: font.body, fontWeight: weight.semibold },
    documentMeta: { color: palette.ink2, fontSize: font.micro, fontWeight: weight.regular, marginTop: 2 },
    managementPanel: { gap: 18 },
    managementBlock: { gap: 10 },
    chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
    scopeChip: { backgroundColor: palette.well, borderColor: palette.transparent, borderRadius: radius.md - 4, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
    scopeChipActive: { backgroundColor: palette.brandWash, borderColor: palette.brandDeep, borderWidth: 1 },
    scopeText: { color: palette.ink1, fontSize: font.label, fontWeight: weight.medium },
    createRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 8 },
    inlineActions: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 8 },
    rowBetween: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "space-between" },
    deleteOutlineButton: { alignItems: "center", backgroundColor: palette.errWash, borderRadius: radius.md - 4, paddingHorizontal: 12, paddingVertical: 8 },
    deleteText: { color: palette.err, fontSize: font.caption, fontWeight: weight.semibold },
    dangerButton: { alignItems: "center", backgroundColor: palette.errWash, borderRadius: radius.md - 2, paddingHorizontal: 12, paddingVertical: 9 },
    dangerText: { color: palette.err, fontSize: font.label, fontWeight: weight.medium },
    errorText: { color: palette.err, fontSize: font.caption, fontWeight: weight.semibold },
    tabRow: { backgroundColor: palette.surface1, borderRadius: radius.sm, flexDirection: "row", gap: 3, padding: 3 },
    tabButton: { alignItems: "center", borderRadius: radius.xs, flex: 1, justifyContent: "center", minHeight: 38, paddingHorizontal: 8, paddingVertical: 7 },
    tabButtonActive: { backgroundColor: palette.surface4, borderColor: palette.hairlineStrong, borderWidth: 1 },
    tabText: { color: palette.ink2, fontSize: font.label, fontWeight: weight.semibold },
    tabTextActive: { color: palette.ink1 },
    footerDoneButton: { alignItems: "center", backgroundColor: palette.brand, borderRadius: radius.md, justifyContent: "center", minHeight: 44, minWidth: 104, paddingHorizontal: 18 },
    footerDoneText: { color: palette.inkInverse, fontSize: font.body, fontWeight: weight.semibold },
    searchResults: { gap: 8 },
    hitRow: { borderTopColor: palette.hairline, borderTopWidth: 1, gap: 4, paddingTop: 10 },
    hitTitle: { color: palette.ink1, fontSize: font.label, fontWeight: weight.semibold },
    hitText: { color: palette.ink1, fontSize: font.label, lineHeight: 18 },
    refPillBtn: {
      alignItems: "center",
      backgroundColor: palette.brandWash,
      borderColor: palette.brandDeep,
      borderRadius: radius.pill,
      borderWidth: 1,
      flexDirection: "row",
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
    },
    refPillText: {
      color: palette.brandLight,
      fontSize: font.micro,
      fontWeight: weight.semibold,
    },
    disclosure: { color: palette.ink2, fontSize: font.label, fontWeight: weight.semibold },
    modeRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, width: "100%" },
    modeButton: { alignItems: "center", borderColor: palette.hairlineStrong, borderRadius: radius.sm, borderWidth: 1, flexBasis: "48%", flexDirection: "row", flexGrow: 1, flexShrink: 1, gap: 4, justifyContent: "center", minHeight: 38, minWidth: 0, paddingHorizontal: 6, paddingVertical: 7 },
    modeButtonActive: { backgroundColor: palette.brand, borderColor: palette.hairline },
    modeText: { color: palette.ink2, fontSize: font.label, fontWeight: weight.semibold },
    modeTextActive: { color: palette.inkInverse },
    modeExplainBox: { backgroundColor: palette.surface1, borderColor: palette.hairline, borderRadius: radius.sm, borderWidth: 1, gap: 4, padding: 6, width: "100%" },
    modeExplainItem: { borderRadius: radius.sm, paddingHorizontal: 8, paddingVertical: 5 },
    modeExplainItemActive: { backgroundColor: palette.surface1, borderColor: palette.hairline, borderWidth: 1 },
    modeExplainText: { color: palette.ink2, fontSize: font.caption, lineHeight: 16 },
    modeExplainTextActive: { color: palette.ink1 },
    modeExplainLabel: { color: palette.ink1, fontWeight: weight.semibold },
    modeExplainLabelActive: { color: palette.ink1, fontWeight: weight.semibold },
    protoSectionHeader: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      justifyContent: "space-between",
      marginBottom: 4,
      paddingHorizontal: 2,
    },
    protoSectionTitle: {
      color: palette.ink1,
      flexShrink: 1,
      fontSize: font.title,
      fontWeight: weight.semibold,
    },
    protoNewKbBtn: {
      alignItems: "center",
      backgroundColor: palette.brand,
      borderColor: palette.hairline,
      borderRadius: radius.sm,
      borderWidth: 1,
      justifyContent: "center",
      paddingHorizontal: 12,
      paddingVertical: 6,
      ...shadow.float,
    },
    protoNewKbBtnText: {
      color: palette.inkInverse,
      fontSize: font.caption,
      fontWeight: weight.semibold,
    },
    kbList: {
      gap: 10,
    },
    kbCard: {
      backgroundColor: palette.surface1,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderWidth: 1,
      gap: 6,
      padding: 13,
      ...shadow.float,
    },
    kbCardSelected: {
      borderColor: palette.hairline,
      borderWidth: 1,
    },
    kbHeaderRow: {
      alignItems: "center",
      flexDirection: "row",
      justifyContent: "space-between",
    },
    kbTitleGroup: {
      alignItems: "center",
      flex: 1,
      flexDirection: "row",
      gap: 6,
      marginRight: 8,
    },
    kbIcon: {
      fontSize: font.body,
    },
    kbTitle: {
      color: palette.ink1,
      flex: 1,
      fontSize: font.body,
      fontWeight: weight.semibold,
    },
    connectedBadge: {
      alignItems: "center",
      backgroundColor: palette.okWash,
      borderColor: palette.hairline,
      borderRadius: radius.pill,
      borderWidth: 1,
      justifyContent: "center",
      paddingHorizontal: 8,
      paddingVertical: 2,
    },
    connectedText: {
      color: palette.ok,
      fontSize: font.micro,
      fontWeight: weight.semibold,
    },
    kbDesc: {
      color: palette.ink2,
      fontSize: font.caption,
      lineHeight: 16,
    },
    kbFooterRow: {
      alignItems: "center",
      flexDirection: "row",
      gap: 12,
      marginTop: 2,
    },
    kbStatText: {
      color: palette.ink3,
      fontSize: font.caption,
      fontWeight: weight.semibold,
    },
    kbManageBtn: {
      alignItems: "center",
      flexDirection: "row",
      gap: 4,
      marginLeft: "auto",
      paddingHorizontal: 4,
      paddingVertical: 2,
    },
    kbManageBtnText: {
      color: palette.ink2,
      fontSize: font.caption,
      fontWeight: weight.semibold,
    },
    emptyCard: {
      alignItems: "center",
      backgroundColor: palette.surface1,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderStyle: "dashed",
      borderWidth: 1,
      padding: 24,
    },
    emptyCardTitle: {
      color: palette.ink1,
      fontSize: font.body,
      fontWeight: weight.semibold,
    },
    emptyCardSubtitle: {
      color: palette.ink3,
      fontSize: font.caption,
      fontWeight: weight.semibold,
      marginTop: 4,
    },
    docPanel: {
      backgroundColor: palette.surface1,
      borderColor: palette.hairline,
      borderRadius: radius.md,
      borderWidth: 1,
      gap: 8,
      padding: 13,
      ...shadow.float,
    },
    docPanelHeader: {
      alignItems: "center",
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      justifyContent: "space-between",
      paddingBottom: 4,
    },
    docPanelTitle: {
      color: palette.ink1,
      flexShrink: 1,
      fontSize: font.body,
      fontWeight: weight.semibold,
    },
    uploadDocBtn: {
      alignItems: "center",
      backgroundColor: palette.surface1,
      borderColor: palette.hairline,
      borderRadius: radius.sm,
      borderWidth: 1,
      justifyContent: "center",
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    uploadDocBtnText: {
      color: palette.ink1,
      fontSize: font.caption,
      fontWeight: weight.semibold,
    },
    emptyDocBox: {
      paddingVertical: 14,
    },
    emptyDocText: {
      color: palette.ink3,
      fontSize: font.caption,
      fontWeight: weight.regular,
      textAlign: "center",
    },
    docItemRow: {
      alignItems: "center",
      borderBottomColor: palette.hairline,
      borderBottomWidth: 1,
      flexDirection: "row",
      justifyContent: "space-between",
      paddingVertical: 8,
    },
    docItemRowLast: {
      borderBottomWidth: 0,
    },
    docInfo: {
      flex: 1,
      gap: 3,
      marginRight: 8,
      minWidth: 0,
    },
    docTitle: {
      color: palette.ink1,
      fontSize: font.label,
      fontWeight: weight.semibold,
    },
    docMeta: {
      color: palette.ink3,
      fontSize: font.micro,
      fontWeight: weight.regular,
    },
    docActions: {
      alignItems: "center",
      flexDirection: "row",
      flexShrink: 0,
      gap: 6,
    },
    docStatusBadge: {
      alignItems: "center",
      backgroundColor: palette.surface1,
      borderColor: palette.hairline,
      borderRadius: radius.pill,
      borderWidth: 1,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    docStatusBadgeReady: {
      backgroundColor: palette.okWash,
    },
    docStatusBadgeFailed: {
      backgroundColor: palette.errWash,
    },
    docStatusText: {
      color: palette.ink2,
      fontSize: font.micro,
      fontWeight: weight.semibold,
    },
    docStatusTextReady: {
      color: palette.ok,
    },
    docStatusTextFailed: {
      color: palette.err,
    },
    docDeleteBtn: {
      padding: 4,
    },
    docDeleteBtnText: {
      color: palette.ink3,
      fontSize: font.label,
      fontWeight: weight.semibold,
    },
  });
