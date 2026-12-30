package agent

import (
	"path/filepath"
	"strings"

	sessionresult "myai/core/application/session/result"
	compaction "myai/core/domain/compaction"
	"myai/core/domain/generation"
	domainmodel "myai/core/domain/model"
	"myai/core/llm"
	agentplan "myai/core/plan"
	"myai/core/remote/protocol"
	"myai/core/service"
	"myai/core/session"
	"myai/core/skill"
)

func contextInfoPayload(info service.ContextInfo) protocol.ContextInfo {
	var requestContext *protocol.RequestContext
	if sample := info.RequestContext; sample != nil {
		requestContext = &protocol.RequestContext{
			Model: sample.Model, WindowTokens: sample.WindowTokens, MessageTokens: sample.MessageTokens,
			SystemTokens: sample.SystemTokens, SkillTokens: sample.SkillTokens, MCPToolTokens: sample.MCPToolTokens,
			OtherToolTokens: sample.OtherToolTokens, OtherTokens: sample.OtherTokens,
			OutputReserveTokens: sample.OutputReserveTokens, SafetyReserveTokens: sample.SafetyReserveTokens,
		}
	}
	return protocol.ContextInfo{
		WindowK:           info.WindowK,
		FullTokens:        info.FullTokens,
		SelectedTokens:    info.SelectedTokens,
		SummaryTokens:     info.SummaryTokens,
		PrefixTokens:      info.PrefixTokens,
		CacheableTokens:   info.CacheableTokens,
		FullMessages:      info.FullMessages,
		SelectedMessages:  info.SelectedMessages,
		CompactedMessages: info.CompactedMessages,
		HasSummary:        info.HasSummary,
		Truncated:         info.Truncated,
		SummaryVersion:    info.SummaryVersion,
		SummaryHash:       info.SummaryHash,
		PrefixHash:        info.PrefixHash,
		Checkpoint:        compactionCheckpointPayload(info.Checkpoint),
		RequestContext:    requestContext,
	}
}

func contextStatePayload(state service.ContextState) protocol.ContextInfo {
	payload := contextInfoPayload(state.Info)
	payload.Summary = state.Summary
	if state.Checkpoint != nil {
		payload.Summary = state.Checkpoint.DisplaySummary()
	}
	payload.Checkpoint = compactionCheckpointPayload(state.Checkpoint)
	return payload
}

func compactionCheckpointPayload(checkpoint *compaction.Checkpoint) *protocol.CompactionCheckpoint {
	if checkpoint == nil {
		return nil
	}
	data := checkpoint.SummaryData
	return &protocol.CompactionCheckpoint{
		Version: checkpoint.Version, SourceStartMessage: checkpoint.SourceStartMessage,
		SourceEndMessage: checkpoint.SourceEndMessage, SourceHistoryHash: checkpoint.SourceHistoryHash,
		Summary: checkpoint.Summary, SummaryData: &protocol.CompactionSummary{
			CurrentGoal: data.CurrentGoal, Preferences: append([]string(nil), data.Preferences...),
			Constraints: append([]string(nil), data.Constraints...), Decisions: append([]string(nil), data.Decisions...),
			CompletedWork: append([]string(nil), data.CompletedWork...), ModifiedFiles: append([]string(nil), data.ModifiedFiles...),
			ToolVerification: append([]string(nil), data.ToolVerification...), Problems: append([]string(nil), data.Problems...),
			OpenTasks: append([]string(nil), data.OpenTasks...), NextSteps: append([]string(nil), data.NextSteps...),
			References: append([]string(nil), data.References...),
		}, CreatedAt: checkpoint.CreatedAt,
	}
}

func generationSettingsPayload(settings generation.Settings) protocol.GenerationSettings {
	return protocol.GenerationSettings{
		Temperature:     settings.Temperature,
		TopP:            settings.TopP,
		MaxOutputTokens: settings.MaxOutputTokens,
		ReasoningLevel:  settings.ReasoningLevel,
	}
}

func generationSettingsFromPayload(settings protocol.GenerationSettings) generation.Settings {
	return generation.Settings{
		Temperature:     settings.Temperature,
		TopP:            settings.TopP,
		MaxOutputTokens: settings.MaxOutputTokens,
		ReasoningLevel:  settings.ReasoningLevel,
	}
}

func sessionGenerationPreferencesPayload(sessionID string, preferences service.SessionPreferencesView) protocol.SessionGenerationPreferences {
	return protocol.SessionGenerationPreferences{
		SessionID:        strings.TrimSpace(sessionID),
		SessionOverrides: generationSettingsPayload(preferences.SessionOverrides),
		ModelDefaults:    generationSettingsPayload(preferences.ModelDefaults),
		Effective: protocol.ResolvedGenerationSettings{
			Temperature:     preferences.Effective.Temperature,
			TopP:            preferences.Effective.TopP,
			MaxOutputTokens: preferences.Effective.MaxOutputTokens,
			ReasoningLevel:  preferences.Effective.ReasoningLevel,
		},
		StyleInstruction: preferences.StyleInstruction,
	}
}

func compactInfoPayload(info service.CompactInfo) protocol.CompactInfo {
	return protocol.CompactInfo{
		Triggered:         info.Triggered,
		Reason:            info.Reason,
		BeforeTokens:      info.BeforeTokens,
		AfterTokens:       info.AfterTokens,
		NewMessages:       info.NewMessages,
		CompactedMessages: info.CompactedMessages,
		SummaryTokens:     info.SummaryTokens,
		SummaryVersion:    info.SummaryVersion,
		SummaryHash:       info.SummaryHash,
		PrefixHash:        info.PrefixHash,
		CacheableTokens:   info.CacheableTokens,
		Checkpoint:        compactionCheckpointPayload(info.Checkpoint),
	}
}

func resolveSessionID(payloadSessionID string, messageSessionID string, currentSessionID string) string {
	sessionID := strings.TrimSpace(payloadSessionID)
	if sessionID == "" {
		sessionID = strings.TrimSpace(messageSessionID)
	}
	if sessionID == "" {
		sessionID = strings.TrimSpace(currentSessionID)
	}
	return sessionID
}

func sessionSummaries(sessions []sessionresult.SessionListItem) []protocol.SessionSummary {
	summaries := make([]protocol.SessionSummary, 0, len(sessions))
	for _, session := range sessions {
		summaries = append(summaries, protocol.SessionSummary{
			ID:             session.ID,
			Title:          session.Title,
			TitleRevision:  session.TitleRevision,
			Model:          session.Model,
			AgentMode:      agentModePayload(session.AgentMode),
			PermissionMode: session.PermissionMode,
			ContextWindowK: session.ContextWindowK,
			ReasoningLevel: session.ReasoningLevel,
			Usage:          tokenUsageResultToPayload(session.Usage),
			LastUsage:      tokenUsageResultToPayload(session.LastUsage),
			CurrentPlan:    planPayload(session.CurrentPlan),
			RAG:            ragSettingsPayload(session.RAGSettings),
			Deleted:        session.Deleted,
			DeletedAt:      session.DeletedAt,
			CreatedAt:      session.CreatedAt,
			UpdatedAt:      session.UpdatedAt,
		})
	}
	return summaries
}

func ragSettingsPayload(settings session.RAGSettings) protocol.RAGSettings {
	settings = session.CloneRAGSettings(settings)
	return protocol.RAGSettings{
		Mode: string(settings.Mode), KnowledgeBaseIDs: settings.KnowledgeBaseIDs,
		CategoryIDs: settings.CategoryIDs, TopK: settings.TopK,
	}
}

func sessionHistoryMessages(records []sessionresult.MessageListItem) []protocol.SessionHistoryMessage {
	messages := make([]protocol.SessionHistoryMessage, 0, len(records))
	for _, record := range records {
		messages = append(messages, protocol.SessionHistoryMessage{
			ID:            record.ID,
			Role:          record.Role,
			Content:       remoteToolResult(record.ToolName, record.Content),
			Reasoning:     record.Reasoning,
			ToolCallID:    record.ToolCallID,
			ToolName:      record.ToolName,
			ToolArguments: remoteToolArguments(record.ToolName, record.ToolArguments),
			ToolError:     record.ToolError,
			ToolStatus:    record.ToolStatus,
			ToolErrorCode: record.ToolErrorCode,
			ToolTruncated: record.ToolTruncated,
			Usage:         tokenUsageRecordFromMessage(record),
			CreatedAt:     record.CreatedAt,
		})
	}
	return messages
}

func localHistoryUpToDate(local protocol.SessionHistoryMetaPayload, remote sessionresult.MessageHistoryMeta) bool {
	if int64(local.LocalMessageCount) != remote.MessageCount {
		return false
	}
	if strings.TrimSpace(local.LocalLastMessageID) != strings.TrimSpace(remote.LastMessageID) {
		return false
	}
	if local.LocalHistoryVersion != 0 && local.LocalHistoryVersion != remote.HistoryVersion {
		return false
	}
	return true
}

func tokenUsageRecordFromMessage(record sessionresult.MessageListItem) protocol.TokenUsage {
	return protocol.TokenUsage{
		PromptTokens:          record.PromptTokens,
		CompletionTokens:      record.CompletionTokens,
		TotalTokens:           record.TotalTokens,
		ReasoningTokens:       record.ReasoningTokens,
		PromptCachedTokens:    record.PromptCachedTokens,
		PromptCacheReported:   record.PromptCacheReported,
		PromptCacheIncomplete: record.PromptCacheIncomplete,
		Available: record.PromptTokens > 0 ||
			record.CompletionTokens > 0 ||
			record.TotalTokens > 0 ||
			record.ReasoningTokens > 0 ||
			record.PromptCachedTokens > 0,
	}
}

func tokenUsageResultToPayload(usage *sessionresult.TokenUsage) *protocol.TokenUsage {
	if usage == nil {
		return nil
	}
	payload := protocol.TokenUsage{
		PromptTokens:          usage.PromptTokens,
		CompletionTokens:      usage.CompletionTokens,
		TotalTokens:           usage.TotalTokens,
		ReasoningTokens:       usage.ReasoningTokens,
		PromptCachedTokens:    usage.PromptCachedTokens,
		PromptCacheReported:   usage.PromptCacheReported,
		PromptCacheIncomplete: usage.PromptCacheIncomplete,
		Available:             usage.Available,
	}
	if tokenUsagePayloadIsZero(payload) {
		return nil
	}
	return &payload
}

func tokenUsagePayloadPtr(usage llm.TokenUsage) *protocol.TokenUsage {
	payload := tokenUsagePayload(usage)
	if tokenUsagePayloadIsZero(payload) {
		return nil
	}
	return &payload
}

func tokenUsagePayloadIsZero(usage protocol.TokenUsage) bool {
	return usage == (protocol.TokenUsage{})
}

func planPayload(currentPlan *agentplan.Plan) *protocol.Plan {
	if currentPlan == nil {
		return nil
	}
	payload := &protocol.Plan{
		ID:         currentPlan.ID,
		SessionID:  currentPlan.SessionID,
		Goal:       currentPlan.Goal,
		Status:     currentPlan.Status,
		Revision:   currentPlan.Revision,
		RawContent: currentPlan.RawContent,
		Steps:      make([]protocol.PlanStep, 0, len(currentPlan.Steps)),
		CreatedAt:  currentPlan.CreatedAt,
		UpdatedAt:  currentPlan.UpdatedAt,
	}
	for _, step := range currentPlan.Steps {
		payload.Steps = append(payload.Steps, protocol.PlanStep{
			ID:           step.ID,
			Order:        step.Order,
			Title:        step.Title,
			Description:  step.Description,
			Dependencies: append([]string(nil), step.Dependencies...),
			Status:       step.Status,
			RetryCount:   step.RetryCount,
			MaxRetries:   step.MaxRetries,
			LastError:    step.LastError,
			AgentTaskID:  step.AgentTaskID,
			StartedAt:    step.StartedAt,
			CompletedAt:  step.CompletedAt,
		})
	}
	return payload
}

func sessionPlanExecuteUpdatePayload(sessionID string, currentPlan *agentplan.Plan) protocol.SessionPlanExecuteUpdatePayload {
	return protocol.SessionPlanExecuteUpdatePayload{
		SessionID: strings.TrimSpace(sessionID),
		Plan:      planPayload(currentPlan),
	}
}

func modelSummaries(models []llm.ModelInfo) []protocol.ModelSummary {
	summaries := make([]protocol.ModelSummary, 0, len(models))
	for _, model := range models {
		summaries = append(summaries, protocol.ModelSummary{
			ID:                  model.ID,
			Name:                model.Name,
			Provider:            model.Provider,
			Protocol:            string(model.Protocol),
			AuthType:            string(model.AuthType),
			BaseURL:             model.BaseURL,
			HasAPIKey:           model.HasAPIKey,
			ModelName:           model.ModelName,
			Enabled:             model.Enabled,
			IsDefault:           model.IsDefault,
			ContextWindowTokens: model.ContextWindowTokens,
			MaxOutputTokens:     model.MaxOutputTokens,
			Defaults:            generationSettingsPayload(model.DefaultGenerationSettings),
			Capabilities:        modelCapabilitiesPayload(model.Capabilities),
			IsRouteGroup:        model.IsRouteGroup,
			RouteStrategy:       model.RouteStrategy,
		})
	}
	return summaries
}

func modelCapabilitiesPayload(capabilities domainmodel.ModelCapabilities) protocol.ModelCapabilities {
	return protocol.ModelCapabilities{
		InputTypes:                 inputCapabilityStrings(capabilities.InputTypes),
		StructuredOutput:           capabilities.StructuredOutput,
		NativeWebSearch:            capabilities.NativeWebSearch,
		ConversationSystemMessages: capabilities.ConversationSystemMessages,
		ReasoningLevels:            append([]string(nil), capabilities.ReasoningLevels...),
		ReasoningParameterMapping:  capabilities.ReasoningParameterMapping,
	}
}

func inputCapabilityStrings(values []domainmodel.InputCapability) []string {
	if len(values) == 0 {
		return nil
	}
	result := make([]string, 0, len(values))
	for _, value := range values {
		result = append(result, string(value))
	}
	return result
}

func skillSummaries(root string, skills []skill.Skill) []protocol.SkillSummary {
	summaries := make([]protocol.SkillSummary, 0, len(skills))
	for _, item := range skills {
		summaries = append(summaries, protocol.SkillSummary{
			Name:        item.Name,
			Description: item.Description,
			Path:        skillDisplayPath(root, item.Path),
			Triggers:    append([]string(nil), item.Triggers...),
			UpdatedAt:   item.UpdatedAt,
		})
	}
	return summaries
}

func assetSummaries(assets []sessionresult.AssetListItem) []protocol.AssetSummary {
	summaries := make([]protocol.AssetSummary, 0, len(assets))
	for _, asset := range assets {
		summaries = append(summaries, protocol.AssetSummary{
			ID:          asset.ID,
			AssetID:     asset.AssetID,
			BusinessID:  asset.BusinessID,
			Checksum:    asset.Checksum,
			MaxVisits:   asset.MaxVisits,
			SessionID:   asset.SessionID,
			RequestID:   asset.RequestID,
			ToolCallID:  asset.ToolCallID,
			ToolName:    asset.ToolName,
			Path:        asset.LocalPath,
			FileName:    asset.FileName,
			ContentType: asset.ContentType,
			Size:        asset.Size,
			ShortURL:    asset.ShortURL,
			Code:        asset.ShortCode,
			ExpiresAt:   asset.ExpiresAt,
			CreatedAt:   asset.CreatedAt,
		})
	}
	return summaries
}

func skillDisplayPath(root string, path string) string {
	root = strings.TrimSpace(root)
	path = strings.TrimSpace(path)
	if root != "" && path != "" {
		if rel, err := filepath.Rel(root, path); err == nil && rel != "." && !strings.HasPrefix(rel, "..") {
			return filepath.ToSlash(rel)
		}
	}
	return filepath.ToSlash(path)
}

func tokenUsagePayload(usage llm.TokenUsage) protocol.TokenUsage {
	return protocol.TokenUsage{
		PromptTokens:          usage.PromptTokens,
		CompletionTokens:      usage.CompletionTokens,
		TotalTokens:           usage.TotalTokens,
		ReasoningTokens:       usage.ReasoningTokens,
		PromptCachedTokens:    usage.PromptCachedTokens,
		PromptCacheReported:   usage.PromptCacheReported,
		PromptCacheIncomplete: usage.PromptCacheIncomplete,
		Available:             usage.Available,
	}
}

func findSessionSummary(sessions []protocol.SessionSummary, sessionID string) protocol.SessionSummary {
	for _, session := range sessions {
		if session.ID == sessionID {
			return session
		}
	}
	return protocol.SessionSummary{}
}

func agentModePayload(mode string) string {
	if strings.TrimSpace(mode) == "plan" {
		return "plan"
	}
	return "chat"
}
