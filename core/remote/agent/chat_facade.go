package agent

import (
	"context"

	agentrunresult "myai/core/application/agentrun/result"
	imageresult "myai/core/application/imagemodel/result"
	modelcommand "myai/core/application/model/command"
	lifecycleresult "myai/core/application/session/lifecycle/result"
	sessionresult "myai/core/application/session/result"
	"myai/core/domain/generation"
	domainimagemodel "myai/core/domain/imagemodel"
	modelroute "myai/core/domain/modelroute"
	"myai/core/llm"
	agentplan "myai/core/plan"
	"myai/core/service"
	"myai/core/session"
	"myai/core/skill"
)

type ChatGenerationFacade interface {
	// 远程层只声明实际使用的方法，避免依赖 ChatService 的全部实现细节。
	SendMessageStreamForSession(ctx context.Context, sessionID string, input string, stream llm.ChatStreamHandler) (service.ChatResponse, error)
	EnqueueTurnInput(sessionID, input string) error
	RegenerateLastMessageStreamForSession(ctx context.Context, sessionID string, stream llm.ChatStreamHandler) (service.ChatResponse, error)
	ExecutePlanStreamForSession(ctx context.Context, sessionID string, stream llm.ChatStreamHandler, onPlanUpdate func(*agentplan.Plan)) (service.ChatResponse, error)
}

type SessionLifecycleFacade interface {
	NewSession(ctx context.Context) error
	LoadSession(ctx context.Context, sessionID string) error
	RenameSession(ctx context.Context, sessionID, title string) (lifecycleresult.RenameSession, error)
	DeleteSession(ctx context.Context, sessionID string) error
	RestoreSession(ctx context.Context, sessionID string) error
}

type SessionQueryFacade interface {
	ListSessionsWithDeleted(ctx context.Context, includeDeleted bool) ([]sessionresult.SessionListItem, error)
	ListSessionMessages(ctx context.Context, sessionID string) ([]sessionresult.MessageListItem, error)
	SessionHistoryMeta(ctx context.Context, sessionID string) (sessionresult.MessageHistoryMeta, error)
	ListSessionMessagesAfter(ctx context.Context, sessionID string, afterMessageID string, limit int) ([]sessionresult.MessageListItem, bool, error)
	ListAssets(ctx context.Context, sessionID string, limit int) ([]sessionresult.AssetListItem, error)
	ContextInfoForSession(ctx context.Context, sessionID string) (service.ContextInfo, error)
	ContextStateForSession(ctx context.Context, sessionID string) (service.ContextState, error)
	ListAgentRuns(ctx context.Context, sessionID string, limit int, runIDs ...string) ([]agentrunresult.Snapshot, error)
}

type SessionSettingsFacade interface {
	SetPermissionModeForSession(ctx context.Context, sessionID string, mode string) error
	SetAgentModeForSession(ctx context.Context, sessionID string, mode string) error
	SetContextWindowKForSession(ctx context.Context, sessionID string, windowK int) error
	SetRAGSettingsForSession(ctx context.Context, sessionID string, settings session.RAGSettings) error
	SetGenerationSettingsForSession(ctx context.Context, sessionID string, settings generation.Settings) error
	SetStyleInstructionForSession(ctx context.Context, sessionID string, instruction string) error
	SessionPreferencesForSession(ctx context.Context, sessionID string) (service.SessionPreferencesView, error)
	CompactSession(ctx context.Context, sessionID string) (service.ContextInfo, error)
	SwitchModelForSession(ctx context.Context, sessionID string, modelID string) error
}

type CurrentSessionFacade interface {
	CurrentSessionID() string
	CurrentModelID() string
	CurrentPermissionMode() session.PermissionMode
	CurrentAgentMode() session.AgentMode
	CurrentPlan() *agentplan.Plan
	CurrentContextWindowK() int
	CurrentUsage() llm.TokenUsage
	CurrentLastUsage() llm.TokenUsage
}

type CatalogFacade interface {
	ListModels() []llm.ModelInfo
	AddModelConfig(ctx context.Context, command modelcommand.AddConfig) error
	UpdateModelConfig(ctx context.Context, command modelcommand.UpdateConfig) error
	SetModelEnabled(ctx context.Context, command modelcommand.SetEnabled) error
	SetDefaultModel(ctx context.Context, command modelcommand.SetDefault) error
	DeleteModelConfig(ctx context.Context, command modelcommand.DeleteConfig) error
	TestModelConfig(ctx context.Context, command modelcommand.AddConfig) (int64, error)
	ListImageModelConfigs(ctx context.Context) ([]domainimagemodel.Summary, string, error)
	AddImageModelConfig(ctx context.Context, config domainimagemodel.Config) (imageresult.MutationResult, error)
	TestImageModelConfig(ctx context.Context, config domainimagemodel.Config) (imageresult.TestResult, error)
	UpdateImageModelConfig(ctx context.Context, config domainimagemodel.Config) (imageresult.MutationResult, error)
	DeleteImageModelConfig(ctx context.Context, id string) (imageresult.MutationResult, error)
	SetImageModelEnabled(ctx context.Context, id string, enabled bool) (imageresult.MutationResult, error)
	SetDefaultImageModel(ctx context.Context, id string) (imageresult.MutationResult, error)
	ListSkills(ctx context.Context) ([]skill.Skill, error)
	ReloadSkills(ctx context.Context, reason string) ([]skill.Skill, error)
	SkillRoot() string
}

type ChatFacade interface {
	ChatGenerationFacade
	SessionLifecycleFacade
	SessionQueryFacade
	SessionSettingsFacade
	CurrentSessionFacade
	CatalogFacade
}

type ModelRouteGroupFacade interface {
	ListModelRouteGroups(ctx context.Context) ([]modelroute.Group, error)
	SaveModelRouteGroup(ctx context.Context, group modelroute.Group) (modelroute.Group, error)
	DeleteModelRouteGroup(ctx context.Context, id string) error
}
