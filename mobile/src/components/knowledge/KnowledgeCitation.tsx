import { createContext, useContext } from "react";
import { Linking, Pressable, Text, View } from "react-native";

import type { KnowledgeCitation as Citation, KnowledgeSourceResult } from "../../protocol";
import type { ButtonFeedback } from "../../types/ui";
import { ResponsiveFormModal } from "../common/ResponsiveFormModal";
import { useAppTheme } from "../../theme/ThemeProvider";

export const KnowledgeCitationContext = createContext<((sessionID: string, citation: Citation) => void) | null>(null);

export function KnowledgeToolCitations({ sessionID, result }: { sessionID?: string; result?: string }) {
  const open = useContext(KnowledgeCitationContext);
  if (!open || !sessionID || !result) return null;
  let hits: (Citation & { source_name?: string })[];
  try {
    const value = JSON.parse(result);
    if (!Array.isArray(value?.hits)) return null;
    hits = value.hits.filter((hit: Citation | null) => hit && typeof hit.knowledge_base_id === "string" &&
      typeof hit.chunk_id === "string" && typeof hit.version_id === "string");
  } catch {
    return null;
  }
  return hits.length ? (
    <View style={{ gap: 8 }}>
      {hits.map((hit) => (
        <Pressable accessibilityRole="button" key={hit.chunk_id} onPress={() => open(sessionID, hit)}>
          <CitationLabel>{hit.source_name || "查看知识库来源"}</CitationLabel>
        </Pressable>
      ))}
    </View>
  ) : null;
}

function CitationLabel({ children }: { children: string }) {
  const { palette } = useAppTheme();
  return <Text style={{ color: palette.brandLight }}>{children}</Text>;
}

export function KnowledgeCitationModal({ buttonFeedback, source, error, visible, onClose, onError }: {
  buttonFeedback: ButtonFeedback;
  source?: KnowledgeSourceResult;
  error?: string;
  visible: boolean;
  onClose: () => void;
  onError: (message: string) => void;
}) {
  const { palette } = useAppTheme();
  return (
    <ResponsiveFormModal
      buttonFeedback={buttonFeedback}
      visible={visible}
      onClose={onClose}
      title={source?.target?.document_title || "知识库来源"}
      footer={source?.document_url ? (
        <Pressable accessibilityRole="link" onPress={() => {
          const target = source.document_url;
          if (target?.startsWith("https://")) void Linking.openURL(target).catch(() => onError("无法打开 Knowledge 控制台。"));
        }}>
          <CitationLabel>查看完整文档</CitationLabel>
        </Pressable>
      ) : null}
    >
      <View style={{ gap: 12 }}>
        {error ? <Text style={{ color: palette.err }}>{error}</Text> : null}
        {!source && !error ? <Text style={{ color: palette.ink2 }}>正在读取来源…</Text> : null}
        {source?.status === "source_changed" ? <Text style={{ color: palette.ink2 }}>
          {source.requery_required ? "文档已换版，请重新检索。" : "来源已修订，以下为当前内容。"}
        </Text> : null}
        {source?.before?.map((chunk) => <Text key={chunk.chunk_id} selectable style={{ color: palette.ink2 }}>{chunk.text}</Text>)}
        {source?.target?.text ? <Text selectable style={{ color: palette.ink1 }}>{source.target.text}</Text> : null}
        {source?.after?.map((chunk) => <Text key={chunk.chunk_id} selectable style={{ color: palette.ink2 }}>{chunk.text}</Text>)}
        {source?.truncated ? <Text style={{ color: palette.ink2 }}>内容因响应预算限制已截断。</Text> : null}
      </View>
    </ResponsiveFormModal>
  );
}
