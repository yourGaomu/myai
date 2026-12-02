package service

import (
	"context"

	agentrunapi "myai/core/application/agentrun/api"
	compactionapi "myai/core/application/chat/compaction/api"
	chatcontextapi "myai/core/application/chat/context/api"
	generationapi "myai/core/application/chat/generation/api"
	generationport "myai/core/application/chat/generation/port"
	planapi "myai/core/application/chat/plan/api"
	planport "myai/core/application/chat/plan/port"
	chatretrievalapi "myai/core/application/chat/retrieval/api"
	imagemodelapi "myai/core/application/imagemodel/api"
	modelapi "myai/core/application/model/api"
	routegroupapi "myai/core/application/modelroute/api"
	bootstrapapi "myai/core/application/session/bootstrap/api"
	currentapi "myai/core/application/session/current/api"
	lifecycleapi "myai/core/application/session/lifecycle/api"
	loadapi "myai/core/application/session/load/api"
	messageapi "myai/core/application/session/message/api"
	queryapi "myai/core/application/session/query/api"
	settingsapi "myai/core/application/session/settings/api"
	skillapi "myai/core/application/skill/api"
	filesport "myai/core/port/files"
	imagemodelport "myai/core/port/imagemodel"
	modelport "myai/core/port/model"
	repository "myai/core/port/repository"
)

type ChatEventPublisher interface {
	SessionChanged(ctx context.Context, sessionID string, reason string)
	SkillReloaded(ctx context.Context, skillCount int, reason string)
}

type ChatDependencies struct {
	// ChatDependencies 只组合应用接口和共享 port；具体 adapter 在 composition/chat 中注入。
	// AutoPlanEnabled lets root user sessions automatically orchestrate
	// development requests while leaving explicit plan mode available.
	AutoPlanEnabled bool
	// AutoPlanClassifier controls the structured decision that determines
	// whether an incoming request enters autonomous planning. When nil, the
	// compatibility RuleBasedAutoPlanClassifier is used.
	AutoPlanClassifier AutoPlanClassifier
	IntentController   *IntentController
	Models             modelport.Registry
	ModelMetadata      modelport.MetadataProvider

	GenerationTasks   generationapi.TaskService
	TurnInputQueue    generationport.PendingTurnInput
	PlanExecution     planapi.Service
	SessionCompaction compactionapi.SessionService
	ContextQueries    chatcontextapi.QueryService
	RetrievalContext  chatretrievalapi.ContextPreparer
	UserMessages      planport.UserMessagePersistence

	SessionLoader    loadapi.Service
	SessionLifecycle lifecycleapi.UseCase
	SessionSettings  settingsapi.UseCase
	SessionQueries   queryapi.SessionQueryService
	MessageQueries   queryapi.MessageQueryService
	MessageCommands  messageapi.CommandService
	CurrentState     currentapi.StateQueryService
	SessionBootstrap bootstrapapi.Service

	ModelConfig         modelapi.ConfigService
	RouteGroups         routegroupapi.Service
	ImageModels         imagemodelport.Registry
	ImageModelConfig    imagemodelapi.ConfigService
	ModelQueries        modelapi.QueryService
	SkillCatalog        skillapi.CatalogService
	Events              ChatEventPublisher
	AgentRunQueries     agentrunapi.QueryService
	ContinuationControl repository.SessionContinuationStore
	// OnPendingTurnError receives errors from asynchronous parent-agent wakeups.
	// The wakeup itself is best-effort; durable mailbox messages remain queued
	// when generation fails and can be retried by a later event or recovery.
	OnPendingTurnError  func(error)
	FlushPersistence    func(context.Context) error
	RecordUploadedAsset func(context.Context, string, string, filesport.Asset) error
	LookupSessionAsset  filesport.SessionAssetLookup
	AssetFiles          filesport.Service
	// BlockSession persists a session tombstone before destructive store writes.
	// ResumeSession starts a new epoch after a successful clear or restore.
	BlockSession  func(context.Context, string) error
	ResumeSession func(context.Context, string) error
}
